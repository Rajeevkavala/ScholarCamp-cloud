"""Small original synthetic documents, generated locally in memory."""

import io
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from pypdf import PdfWriter


def pdf():
    stream = io.BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(width=595, height=842)
    writer.add_metadata({"/Title": "Synthetic student resume"})
    writer.write(stream)
    return stream.getvalue()


def docx(variant="docx"):
    types = b"""<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/word/document.xml"
        ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
    </Types>"""
    rels = b"""<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Target="word/document.xml"
        Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"/>
    </Relationships>"""
    body = b"""<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body><w:p><w:r><w:t>Synthetic student, Java project</w:t></w:r></w:p></w:body>
    </w:document>"""
    if variant == "other-type":
        types = types.replace(b"wordprocessingml.document.main", b"spreadsheetml.sheet.main")
    if variant == "other-target":
        rels = rels.replace(b"word/document.xml", b"other.xml")
    if variant == "long-descriptor":
        types += b" " * 65536
    stream = io.BytesIO()
    with ZipFile(stream, "w") as archive:
        archive.writestr(ZipInfo("[Content_Types].xml"), types, ZIP_DEFLATED)
        archive.writestr(ZipInfo("_rels/.rels"), rels, ZIP_DEFLATED)
        archive.writestr(ZipInfo("word/document.xml"), body, ZIP_DEFLATED)
    return stream.getvalue()


if __name__ == "__main__":
    variant = sys.argv[1]
    sys.stdout.buffer.write(pdf() if variant == "pdf" else docx(variant))
