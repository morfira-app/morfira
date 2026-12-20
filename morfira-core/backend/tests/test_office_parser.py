"""Office documents become readable (ADR-027, spike V5).

What is checked is what retrieval needs later: headings as headings, **tables as
tables** (a table row is a statement) and lists as lists. The test files
are created in the test itself — a test corpus in the repo goes stale, and other people's documents
do not
belong in it.
"""

import asyncio
import io

import pytest

pytest.importorskip("docx")
pytest.importorskip("pptx")
pytest.importorskip("openpyxl")

from office_parser import OfficeParser  # noqa: E402

from tests.conftest import ADMIN_HEADERS  # noqa: E402


def _docx_mit_tabelle() -> bytes:
    from docx import Document

    doc = Document()
    doc.add_heading("Urlaubsregelung", level=1)
    doc.add_paragraph("Jeder Mitarbeiter hat dreißig Tage.")
    doc.add_paragraph("Antrag über den Vorgesetzten", style="List Bullet")
    t = doc.add_table(rows=3, cols=2)
    for r, (jahr, tage) in enumerate([("Jahr", "Tage"), ("2025", "30"), ("2026", "32")]):
        t.cell(r, 0).text = jahr
        t.cell(r, 1).text = tage
    puffer = io.BytesIO()
    doc.save(puffer)
    return puffer.getvalue()


def _pptx() -> bytes:
    from pptx import Presentation

    prs = Presentation()
    folie = prs.slides.add_slide(prs.slide_layouts[1])
    folie.shapes.title.text = "Quartalszahlen"
    folie.placeholders[1].text = "Umsatz gestiegen\nKosten stabil"
    puffer = io.BytesIO()
    prs.save(puffer)
    return puffer.getvalue()


def _xlsx() -> bytes:
    from openpyxl import Workbook

    wb = Workbook()
    ws = wb.active
    ws.title = "Umsatz"
    ws.append(["Monat", "Umsatz"])
    ws.append(["Januar", 1200])
    puffer = io.BytesIO()
    wb.save(puffer)
    return puffer.getvalue()


def test_word_behaelt_ueberschrift_liste_und_tabelle():
    erg = asyncio.run(OfficeParser().parse(_docx_mit_tabelle(), "regel.docx"))
    assert "# Urlaubsregelung" in erg.text
    assert "- Antrag über den Vorgesetzten" in erg.text
    # The core of the matter: without table Markdown "2026 32" would stand there as running text,
    # and the question
    # "how many days in 2026?" could no longer be answered.
    assert "| Jahr | Tage |" in erg.text
    assert "| 2026 | 32 |" in erg.text
    assert erg.metadata["tables"] == 1
    assert erg.metadata["format"] == "docx"


def test_folien_werden_zu_abschnitten():
    """The slide is the unit a person remembers — that is where the chunker cuts."""
    erg = asyncio.run(OfficeParser().parse(_pptx(), "zahlen.pptx"))
    assert "## Folie 1: Quartalszahlen" in erg.text
    assert "- Umsatz gestiegen" in erg.text
    assert erg.metadata["slides"] == 1


def test_jedes_blatt_wird_eine_tabelle():
    erg = asyncio.run(OfficeParser().parse(_xlsx(), "zahlen.xlsx"))
    assert "## Umsatz" in erg.text
    assert "| Monat | Umsatz |" in erg.text
    assert "| Januar | 1200 |" in erg.text


def test_zustaendig_ueber_endung_und_mime():
    p = OfficeParser()
    assert p.supports(None, "a.docx") and p.supports(None, "b.PPTX") and p.supports(None, "c.xlsx")
    assert not p.supports(None, "d.pdf")
    assert not p.supports("text/plain", "e.txt")
    assert p.supports(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "ohne-endung"
    )


def test_grosse_tabelle_wird_sichtbar_gekuerzt():
    """A sheet with tens of thousands of rows no longer answers any question — it is truncated, but
    loudly."""
    import office_parser
    from openpyxl import Workbook

    wb = Workbook()
    ws = wb.active
    for i in range(office_parser.MAX_TABELLENZEILEN + 50):
        ws.append([f"Zeile {i}", i])
    puffer = io.BytesIO()
    wb.save(puffer)

    erg = asyncio.run(OfficeParser().parse(puffer.getvalue(), "gross.xlsx"))
    assert "gekürzt nach" in erg.text
    assert f"Zeile {office_parser.MAX_TABELLENZEILEN + 40}" not in erg.text


# --- Scans: better to fail loudly than to be silently empty (ADR-027) ----------------------------


def test_leeres_dokument_wird_nicht_still_aufgenommen(client):
    """The actual finding from V5: a scanned PDF passed through as "processed" in 1 ms — nothing
    embedded, never a hit, no message. Now the reason is shown in the administration."""
    import io as _io

    from tests.test_knowledge_api import setup_collection

    setup_collection(client)
    # A valid PDF with an empty page — exactly what a scan is to pypdf: structure present,
    # no text layer. (Hand-assembled bytes already failed in the parser and would not have
    # tested the case at all.)
    from pypdf import PdfWriter

    schreiber = PdfWriter()
    schreiber.add_blank_page(width=612, height=792)
    puffer = _io.BytesIO()
    schreiber.write(puffer)
    leer = puffer.getvalue()
    res = client.post(
        "/api/v1/ingestion/upload",
        headers=ADMIN_HEADERS,
        data={"collection": "docs"},
        files={"file": ("scan.pdf", _io.BytesIO(leer), "application/pdf")},
    )
    assert res.status_code == 200, res.text
    d = res.json()
    assert d["status"] == "failed"
    # The message names the likely reason and the way to fix it.
    assert "contains no text" in d["error"]
    assert "ocr_parser" in d["error"]


def test_ocr_plugin_wird_inaktiv_ausgeliefert(client):
    """123 MB of system tools are paid for only by those who have scans — and active means loaded
    (ADR-023)."""
    rows = client.get("/api/v1/admin/plugins", headers=ADMIN_HEADERS).json()
    ocr = next((p for p in rows if p["name"] == "ocr_parser"), None)
    assert ocr is not None, "das Plugin wird mitgeliefert"
    assert ocr["active"] is False
    office = next((p for p in rows if p["name"] == "office_parser"), None)
    assert office is not None and office["active"] is True
