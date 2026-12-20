"""Markdown and PDF parser plugins."""

import io

from markdown_parser import MarkdownParser
from pdf_parser import PdfParser


def test_markdown_supports():
    parser = MarkdownParser()
    assert parser.supports(None, "notes.md") is True
    assert parser.supports("text/markdown", "x") is True
    assert parser.supports(None, "notes.txt") is False


async def test_markdown_parse():
    parser = MarkdownParser()
    document = await parser.parse(b"# Titel\n\nText", "notes.md")
    assert document.text.startswith("# Titel")
    assert document.metadata["format"] == "markdown"


def test_pdf_supports():
    parser = PdfParser()
    assert parser.supports("application/pdf", "x") is True
    assert parser.supports(None, "report.PDF") is True
    assert parser.supports("text/plain", "a.txt") is False


async def test_pdf_parse_counts_pages():
    from pypdf import PdfWriter

    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    writer.add_blank_page(width=200, height=200)
    buffer = io.BytesIO()
    writer.write(buffer)

    parser = PdfParser()
    document = await parser.parse(buffer.getvalue(), "leer.pdf")
    assert document.metadata["pages"] == 2
    assert document.metadata["format"] == "pdf"
