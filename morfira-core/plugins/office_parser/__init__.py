"""First-party parser plugin: Office documents (Word, PowerPoint, Excel) as Markdown.

**Why light and not Docling** (spike V5): measured on real documents, `python-docx`,
`python-pptx` and `openpyxl` deliver the same tables as `markitdown` — at 37 MB instead of
269 MB, and at a fraction of Docling, which brings 121 packages including a full CUDA set.
On a two-core VM that has no business being there.

**What this parser deliberately cannot do:** text in images. For that there is text recognition as
a separate, switchable plugin — an image that always lugs it along pays 123 MB for a
case that many installations never have.

The Markdown structure follows what retrieval needs later: headings as headings
(the chunker cuts at them), tables as Markdown tables (a table row is a
statement), lists as lists.
"""

import asyncio
import io
from pathlib import Path
from typing import Any

from app.pluginkernel.contracts import ParsedDocument, ParserPlugin

#: A sheet can have tens of thousands of rows. From here on it is truncated — visibly, not silently:
#: a section made of 40,000 cells no longer answers any question.
MAX_TABELLENZEILEN = 500

ENDUNGEN = {".docx": "docx", ".pptx": "pptx", ".xlsx": "xlsx"}
MIME = {
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
}


def _tabelle(zeilen: list[list[str]]) -> str:
    """Rows as a Markdown table. Empty header cells stay empty — an invented heading would be
    worse than a missing one."""
    if not zeilen:
        return ""
    breite = max(len(z) for z in zeilen)
    gefuellt = [z + [""] * (breite - len(z)) for z in zeilen]
    aus = ["| " + " | ".join(gefuellt[0]) + " |", "|" + "|".join(["---"] * breite) + "|"]
    aus += ["| " + " | ".join(z) + " |" for z in gefuellt[1:]]
    return "\n".join(aus)


def _docx(content: bytes) -> tuple[str, dict[str, Any]]:
    from docx import Document
    from docx.oxml.ns import qn
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    doc = Document(io.BytesIO(content))
    teile: list[str] = []
    tabellen = 0

    for kind in doc.element.body.iterchildren():
        if kind.tag == qn("w:p"):
            p = Paragraph(kind, doc)
            text = p.text.strip()
            if not text:
                continue
            stil = (p.style.name or "").lower()
            if stil.startswith("heading") or stil.startswith("überschrift"):
                ziffern = "".join(c for c in stil if c.isdigit())
                teile.append(f"{'#' * min(int(ziffern or 1), 6)} {text}")
            elif stil.startswith("list") or stil.startswith("aufzähl"):
                teile.append(f"- {text}")
            else:
                teile.append(text)
        elif kind.tag == qn("w:tbl"):
            t = Table(kind, doc)
            zeilen = [[z.text.strip().replace("\n", " ") for z in r.cells] for r in t.rows]
            if zeilen:
                tabellen += 1
                teile.append(_tabelle(zeilen[:MAX_TABELLENZEILEN]))
                if len(zeilen) > MAX_TABELLENZEILEN:
                    teile.append(f"_… gekürzt nach {MAX_TABELLENZEILEN} Zeilen_")

    bilder = sum(1 for _ in doc.element.body.iter(qn("w:drawing")))
    return "\n\n".join(teile), {"tables": tabellen, "images": bilder}


def _pptx(content: bytes) -> tuple[str, dict[str, Any]]:
    from pptx import Presentation

    prs = Presentation(io.BytesIO(content))
    teile: list[str] = []
    tabellen = 0
    for nr, folie in enumerate(prs.slides, 1):
        titel = ""
        rumpf: list[str] = []
        for form in folie.shapes:
            if getattr(form, "has_table", False):
                t = form.table
                zeilen = [[z.text.strip() for z in r.cells] for r in t.rows]
                if zeilen:
                    tabellen += 1
                    rumpf.append(_tabelle(zeilen[:MAX_TABELLENZEILEN]))
                continue
            if not getattr(form, "has_text_frame", False):
                continue
            text = form.text_frame.text.strip()
            if not text:
                continue
            if not titel and form == folie.shapes.title:
                titel = text
            else:
                rumpf += [f"- {z.strip()}" for z in text.splitlines() if z.strip()]
        # The slide is the unit a person remembers — hence one heading per
        # slide, even without a title. The chunker cuts at it.
        teile.append(f"## Folie {nr}: {titel}" if titel else f"## Folie {nr}")
        teile += rumpf
    return "\n".join(teile), {"slides": len(prs.slides), "tables": tabellen}


def _xlsx(content: bytes) -> tuple[str, dict[str, Any]]:
    from openpyxl import load_workbook

    wb = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    teile: list[str] = []
    for blatt in wb.worksheets:
        teile.append(f"## {blatt.title}")
        zeilen: list[list[str]] = []
        gekuerzt = False
        for i, row in enumerate(blatt.iter_rows(values_only=True)):
            if i >= MAX_TABELLENZEILEN:
                gekuerzt = True
                break
            zeilen.append(["" if z is None else str(z) for z in row])
        if zeilen:
            teile.append(_tabelle(zeilen))
        if gekuerzt:
            teile.append(f"_… gekürzt nach {MAX_TABELLENZEILEN} Zeilen_")
    wb.close()
    return "\n".join(teile), {"sheets": len(wb.worksheets)}


class OfficeParser(ParserPlugin):
    def supports(self, mime_type: str | None, filename: str) -> bool:
        if mime_type and mime_type in MIME:
            return True
        return Path(filename).suffix.lower() in ENDUNGEN

    async def parse(
        self, content: bytes, filename: str, mime_type: str | None = None
    ) -> ParsedDocument:
        art = MIME.get(mime_type or "") or ENDUNGEN.get(Path(filename).suffix.lower(), "")
        wege = {"docx": _docx, "pptx": _pptx, "xlsx": _xlsx}
        if art not in wege:
            raise ValueError(f"office_parser kann '{filename}' nicht lesen")
        text, meta = await asyncio.to_thread(wege[art], content)
        return ParsedDocument(
            text=text.strip(), metadata={"filename": filename, "format": art, **meta}
        )
