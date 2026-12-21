"""Offline container checks only. Read a single bounded upload from stdin."""

import io
import re
import resource
import stat
import struct
import sys
import zipfile
from xml.etree import ElementTree

MIB = 1024 * 1024
MAX_PARTS = 256
MAX_XML = 64 * 1024


def require(valid):
    if not valid:
        raise ValueError("Invalid container")


def check_pdf(data):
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
    require(not reader.is_encrypted)
    catalog = reader.trailer["/Root"]
    require(catalog["/Type"] == "/Catalog")
    tree = catalog["/Pages"]
    require(tree["/Type"] == "/Pages" and 1 <= tree["/Count"] <= 100)
    require(len(reader.pages) == tree["/Count"])
    require(all(page.get("/Type") == "/Page" for page in reader.pages))


def package_xml(archive, name):
    # Only the two package descriptors are read. Never read document text,
    # dereference links or extract ZIP members to the filesystem.
    info = archive.getinfo(name)
    require(0 < info.file_size <= MAX_XML)
    with archive.open(info) as stream:
        payload = stream.read(MAX_XML + 1)
    require(len(payload) == info.file_size and b"\x00" not in payload)
    require(b"<!DOCTYPE" not in payload and b"<!ENTITY" not in payload)
    return ElementTree.fromstring(payload.decode("utf-8-sig"))


def check_docx(data):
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
            require(not stat.S_ISLNK(part.external_attr >> 16) and not part.flag_bits & 1)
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


if __name__ == "__main__":
    resource.setrlimit(resource.RLIMIT_CPU, (3, 3))
    resource.setrlimit(resource.RLIMIT_AS, (256 * MIB, 256 * MIB))
    resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))
    try:
        content = sys.stdin.buffer.read(4 * MIB + 1)
        require(0 < len(content) <= 4 * MIB)
        {"pdf": check_pdf, "docx": check_docx}[sys.argv[1]](content)
    except ImportError:
        sys.exit(2)
    except Exception:
        sys.exit(1)
