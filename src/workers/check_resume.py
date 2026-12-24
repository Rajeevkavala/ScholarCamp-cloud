"""Validate one bounded original. Only an explicit extract request reads text."""

import io
import os
import re
import stat
import struct
import sys
import zipfile
from xml.etree import ElementTree

MIB = 1024 * 1024
MAX_PARTS = 256
MAX_XML = 64 * 1024
MAX_TEXT = 64 * 1024


class Encrypted(Exception):
    pass


class BudgetExceeded(Exception):
    pass


def restrict_worker(event, args):
    # No helpers, network, or file creation during parser runs.
    if event.startswith(("socket.", "subprocess.", "os.exec", "os.spawn", "os.system")):
        raise PermissionError
    if event == "open" and args[2] & (os.O_CREAT | os.O_TRUNC | os.O_WRONLY | os.O_RDWR):
        raise PermissionError


class Text:
    def __init__(self):
        self.data = bytearray()

    def append(self, text):
        if len(text) > MAX_TEXT:
            raise BudgetExceeded
        chunk = text.encode("utf-8")
        if len(self.data) + len(chunk) > MAX_TEXT:
            raise BudgetExceeded
        self.data.extend(chunk)


def require(valid):
    if not valid:
        raise ValueError("Invalid container")


def check_pdf(data, output):
    from pypdf import PdfReader, overwrite_configuration

    require(re.match(rb"%PDF-(?:1\.[0-7]|2\.0)[\r\n]", data))
    end = re.search(rb"startxref\s+(\d{1,10})\s+%%EOF\s*\Z", data[-4096:])
    require(end and 0 < int(end[1]) < len(data))
    offset = int(end[1])
    require(re.match(rb"(?:xref\s|\d+\s+\d+\s+obj\b)", data[offset:offset + 64]))
    # Cross-reference and object streams can be compressed even when no page
    # content is requested. Limit their decoding inside this one-shot worker.
    overwrite_configuration(
        jbig2dec_binary=None, maximum_declared_stream_length=4 * MIB,
        zlib_maximum_output_length=8 * MIB, lzw_maximum_output_length=8 * MIB,
        run_length_maximum_output_length=8 * MIB, brotli_maximum_output_length=8 * MIB,
        array_based_stream_maximum_output_length=8 * MIB,
        stream_decoding_work_maximum_length=24 * MIB, page_tree_maximum_page_entries=100,
    )
    reader = PdfReader(io.BytesIO(data), strict=True)
    if reader.is_encrypted:
        raise Encrypted
    catalog = reader.trailer["/Root"]
    require(catalog["/Type"] == "/Catalog")
    tree = catalog["/Pages"]
    require(tree["/Type"] == "/Pages" and 1 <= tree["/Count"] <= 100)
    require(len(reader.pages) == tree["/Count"])
    require(all(page.get("/Type") == "/Page" for page in reader.pages))
    if output is not None:
        if len(reader.pages) > 20:
            raise BudgetExceeded
        for page in reader.pages:
            output.append(page.extract_text())
            output.append("\n")


def package_xml(archive, name, limit=MAX_XML):
    # Only named XML parts in memory. Never follow relationships or unpack to disk.
    info = archive.getinfo(name)
    if info.file_size > limit:
        raise BudgetExceeded
    require(info.file_size > 0)
    with archive.open(info) as stream:
        payload = stream.read(limit + 1)
    require(len(payload) == info.file_size and b"\x00" not in payload)
    require(b"<!DOCTYPE" not in payload and b"<!ENTITY" not in payload)
    return ElementTree.fromstring(payload.decode("utf-8-sig"))


def word_text(archive, output):
    root = package_xml(archive, "word/document.xml", MIB)
    namespaces = ("http://schemas.openxmlformats.org/wordprocessingml/2006/main",
                  "http://purl.oclc.org/ooxml/wordprocessingml/main")
    require(root.tag in {"{" + uri + "}document" for uri in namespaces})
    ns = root.tag.removesuffix("document")
    body = root.find(ns + "body")
    require(body is not None)
    count = 0

    def visit(node, depth):
        nonlocal count
        count += 1
        if count > 32000 or depth > 64:
            raise BudgetExceeded
        if node.tag in (ns + "del", ns + "object", ns + "drawing", ns + "instrText"):
            return
        if node.tag == ns + "t":
            output.append(node.text or "")
        if node.tag in (ns + "tab", ns + "br", ns + "cr"):
            output.append(" " if node.tag == ns + "tab" else "\n")
        for child in node:
            visit(child, depth + 1)
        if node.tag == ns + "p":
            output.append("\n")

    visit(body, 1)


def check_docx(data, output):
    # Bound directory work before constructing ZipFile, including entry count.
    require(data.startswith(b"PK\x03\x04") and len(data) >= 22)
    end = data.rfind(b"PK\x05\x06", -65557)
    require(end >= 0)
    disk, start, here, count, size, offset, comment = struct.unpack_from("<4H2IH", data, end + 4)
    require(disk == start == 0 and here == count and 3 <= count <= MAX_PARTS)
    require(size <= 128 * 1024 and offset + size == end and end + 22 + comment == len(data))
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        parts = archive.infolist()
        require(len(parts) == count and archive.start_dir == offset)
        seen = set()
        total = 0
        for part in parts:
            name = part.filename
            require(name == part.orig_filename and len(name) <= 256 and name.casefold() not in seen)
            require("\\" not in name and ":" not in name and not name.startswith("/"))
            require(not any(piece in ("", ".", "..") for piece in name.removesuffix("/").split("/")))
            if part.flag_bits & 1:
                raise Encrypted
            require(not stat.S_ISLNK(part.external_attr >> 16))
            require(part.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED))
            if part.compress_type == zipfile.ZIP_STORED:
                require(part.file_size == part.compress_size)
            require(part.file_size == 0 or part.compress_size > 0)
            require(part.file_size <= min(8 * MIB, 200 * max(part.compress_size, 1)))
            total += part.file_size
            require(total <= 24 * MIB)
            seen.add(name.casefold())
            require(0 <= part.header_offset < offset)
            flags, method, _, _, crc, packed, raw = struct.unpack_from("<4H3I", data, part.header_offset + 6)
            require(flags == part.flag_bits and method == part.compress_type)
            if not flags & 8:  # Sizes can instead live in a trailing data descriptor.
                require((crc, packed, raw) == (part.CRC, part.compress_size, part.file_size))
            with archive.open(part):  # Check the local header, name and member boundaries.
                pass
        require(archive.getinfo("word/document.xml").file_size > 0)
        require("word/vbaproject.bin" not in seen)
        types = package_xml(archive, "[Content_Types].xml")
        ns = "{http://schemas.openxmlformats.org/package/2006/content-types}"
        main = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
        require(types.tag == ns + "Types")
        require(any(tag.get("PartName") == "/word/document.xml" and tag.get("ContentType") == main
                    for tag in types.findall(ns + "Override")))
        rels = package_xml(archive, "_rels/.rels")
        ns = "{http://schemas.openxmlformats.org/package/2006/relationships}"
        require(rels.tag == ns + "Relationships")
        require(any(tag.get("Target") in {"word/document.xml", "/word/document.xml"}
                    and tag.get("TargetMode", "Internal") == "Internal"
                    and tag.get("Type") in {
                        "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument",
                        "http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument",
                    } for tag in rels.findall(ns + "Relationship")))
        if output is not None:
            word_text(archive, output)


def restrict_resources():
    if os.name != "nt":
        import resource
        resource.setrlimit(resource.RLIMIT_CPU, (3, 3))
        resource.setrlimit(resource.RLIMIT_AS, (256 * MIB, 256 * MIB))
        resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))
        return

    # Each worker owns an unnamed Windows job until process exit. Refuse to
    # parse if the host cannot enforce the CPU, memory and child limits.
    import ctypes as c
    from ctypes.wintypes import DWORD, HANDLE

    class Basic(c.Structure):
        _fields_ = [("cpu", c.c_int64), ("job_cpu", c.c_int64), ("flags", DWORD),
                    ("min_set", c.c_size_t), ("max_set", c.c_size_t), ("active", DWORD),
                    ("affinity", c.c_size_t), ("priority", DWORD), ("schedule", DWORD)]

    class Limits(c.Structure):
        _fields_ = [("basic", Basic), ("counters", c.c_uint64 * 6),
                    ("memory", c.c_size_t), ("job_memory", c.c_size_t),
                    ("peak", c.c_size_t), ("peak_job", c.c_size_t)]

    kernel = c.WinDLL("kernel32", use_last_error=True)
    kernel.CreateJobObjectW.restype = HANDLE
    kernel.GetCurrentProcess.restype = HANDLE
    kernel.SetInformationJobObject.argtypes = [HANDLE, c.c_int, c.c_void_p, DWORD]
    kernel.AssignProcessToJobObject.argtypes = [HANDLE, HANDLE]
    job = kernel.CreateJobObjectW(None, None)
    limits = Limits()
    limits.basic.cpu = 3 * 10_000_000
    limits.basic.active = 1
    limits.basic.flags = 0x02 | 0x08 | 0x100  # process time, active processes, process memory
    limits.memory = 256 * MIB
    if not job or not kernel.SetInformationJobObject(job, 9, c.byref(limits), c.sizeof(limits)):
        raise c.WinError(c.get_last_error())
    if not kernel.AssignProcessToJobObject(job, kernel.GetCurrentProcess()):
        raise c.WinError(c.get_last_error())


if __name__ == "__main__":
    restrict_resources()
    sys.addaudithook(restrict_worker)
    try:
        content = sys.stdin.buffer.read(4 * MIB + 1)
        require(0 < len(content) <= 4 * MIB)
        output = Text() if sys.argv[2:] == ["extract"] else None
        {"pdf": check_pdf, "docx": check_docx}[sys.argv[1]](content, output)
        if output is not None:
            sys.stdout.buffer.write(output.data)
    except Encrypted:
        sys.exit(3)
    except BudgetExceeded:
        sys.exit(4)
    except ImportError:
        sys.exit(2)
    except Exception:
        sys.exit(1)
