"""Small original synthetic documents, generated locally in memory."""

import io
import secrets
import sys
from xml.sax.saxutils import escape
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from pypdf import PdfWriter


LINES = [
    "Education: B.Tech 2027",
    "Projects: Library inventory",
    "Skills: Java, SQL",
    "Experience: Summer intern, date uncertain",
]


def sample_pdf(variant):
    from reportlab.pdfgen.canvas import Canvas

    stream = io.BytesIO()
    canvas = Canvas(stream, invariant=True)
    if variant == "image":
        from PIL import Image
        canvas.drawInlineImage(Image.new("RGB", (2, 2), "white"), 10, 10, 300, 300)
    else:
        for index, line in enumerate(LINES):
            canvas.drawString(65, 750 - index * 30, line)
    canvas.save()
    return stream.getvalue()


def pdf(variant="pdf"):
    stream = io.BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(width=595, height=842)
    writer.add_metadata({"/Title": "Synthetic student resume"})
    if variant == "encrypted":
        writer.encrypt(secrets.token_hex(16))
    if variant == "long-pdf":
        for _ in range(20):
            writer.add_blank_page(width=595, height=842)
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
    if variant in ("facts-docx", "long-docx", "malformed"):
        lines = LINES if variant != "long-docx" else [f"Example project number {i}" for i in range(3000)]
        paragraphs = "".join(f"<w:p><w:r><w:t>{escape(line)}</w:t></w:r></w:p>" for line in lines)
        body = body[:body.index(b"<w:p>")] + paragraphs.encode() + b"</w:body></w:document>"
        if variant == "malformed":
            body = body[:-20]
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
    if variant in ("facts-pdf", "image"):
        result = sample_pdf(variant)
    elif variant in ("pdf", "long-pdf", "encrypted"):
        result = pdf(variant)
    else:
        result = docx(variant)
    sys.stdout.buffer.write(result)
