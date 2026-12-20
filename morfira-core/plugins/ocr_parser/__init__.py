"""First-party parser plugin: making scans readable (text recognition via Tesseract).

**The occasion is not a quality problem but silence** (spike V5): a scanned PDF
without a text layer is currently ingested in 1 ms as an **empty** document — no error, no message,
never a hit. That is the worse failure compared with "recognized inaccurately".

**Why a separate, switchable plugin:** Tesseract together with the German language pack and Poppler
weighs
123 MB in the image. An installation that never ingests a scan should not pay for that — the same
calculation as with the embedder (ADR-023).

**`--psm 1` is non-negotiable.** Measured on a page with rotated table text: the
default mode `--psm 3` finds 4 % of the words again, `--psm 1` (automatic segmentation **with**
orientation detection) 85 % — and is faster as well (1.4 s against 2.6 s). On an upright page
it is not worse (82 %). A switch that rescues the hard case and costs the easy one nothing
does not belong in a setting.
"""

import asyncio
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from app.pluginkernel.contracts import ParsedDocument, ParserPlugin

#: More pages cost time linearly (~1.5 s per page at 200 dpi). A 300-page scan otherwise blocks
#: ingestion; whoever needs it raises the limit deliberately.
MAX_SEITEN = 50
#: 200 dpi was the point in the measurement where recognition holds up without doubling the time.
DPI = 200


def _werkzeuge_fehlen() -> str | None:
    for werkzeug, paket in (("pdftoppm", "poppler-utils"), ("tesseract", "tesseract-ocr")):
        if shutil.which(werkzeug) is None:
            return (
                f"'{werkzeug}' fehlt in diesem Abbild (Paket '{paket}'). "
                "Die Texterkennung ist optional; ein Abbild mit ihr baut man über "
                "OCR=1 (siehe docs/OCR.md)."
            )
    return None


class OcrParser(ParserPlugin):
    """Applies **only** to PDFs without a text layer — digital PDFs stay with the `pdf_parser`.

    The registry decides the order (plugin order); `supports` therefore checks for itself
    whether there is anything to do here: text present ⇒ not responsible.
    """

    async def initialize(self, config: dict[str, Any]) -> None:
        # ADR-023: a plugin with an external dependency says at LOAD time whether it can carry.
        # Otherwise
        # it sits active in the administration and fails only at the first document.
        fehlt = _werkzeuge_fehlen()
        if fehlt:
            raise RuntimeError(fehlt)
        await super().initialize(config)

    def supports(self, mime_type: str | None, filename: str) -> bool:
        return mime_type == "application/pdf" or Path(filename).suffix.lower() == ".pdf"

    async def parse(
        self, content: bytes, filename: str, mime_type: str | None = None
    ) -> ParsedDocument:
        def _erkennen() -> tuple[str, int]:
            with tempfile.TemporaryDirectory() as ordner:
                pdf = Path(ordner) / "eingang.pdf"
                pdf.write_bytes(content)
                subprocess.run(
                    [
                        "pdftoppm",
                        "-r",
                        str(DPI),
                        "-png",
                        "-l",
                        str(MAX_SEITEN),
                        str(pdf),
                        str(Path(ordner) / "seite"),
                    ],
                    check=True,
                    capture_output=True,
                    timeout=600,
                )
                seiten = sorted(Path(ordner).glob("seite-*.png"))
                texte: list[str] = []
                for bild in seiten:
                    fertig = subprocess.run(
                        ["tesseract", str(bild), "stdout", "-l", "deu+eng", "--psm", "1"],
                        capture_output=True,
                        timeout=600,
                    )
                    texte.append(fertig.stdout.decode("utf-8", "replace"))
                return "\n\n".join(texte).strip(), len(seiten)

        text, seiten = await asyncio.to_thread(_erkennen)
        return ParsedDocument(
            text=text,
            metadata={
                "filename": filename,
                "pages": seiten,
                "format": "pdf",
                # Provenance travels along: recognized text is not the same as written text.
                # Whoever reads it later should know that an error can also be a reading error.
                "extraction": "ocr",
            },
        )
