"""First-party parser plugin: PDF text extraction via pypdf.

Deliberately lightweight (no OCR/layout models). For scanned or complex
documents, a Docling-based parser can be added as a separate plugin
against the same contract (ADR-006)."""

import asyncio
import io
from pathlib import Path

from app.pluginkernel.contracts import ParsedDocument, ParserPlugin


class PdfParser(ParserPlugin):
    def supports(self, mime_type: str | None, filename: str) -> bool:
        if mime_type == "application/pdf":
            return True
        return Path(filename).suffix.lower() == ".pdf"

    async def parse(
        self, content: bytes, filename: str, mime_type: str | None = None
    ) -> ParsedDocument:
        def _extract() -> tuple[str, int]:
            from pypdf import PdfReader  # lazy import

            reader = PdfReader(io.BytesIO(content))
            pages = [page.extract_text() or "" for page in reader.pages]
            return "\n\n".join(pages).strip(), len(pages)

        text, page_count = await asyncio.to_thread(_extract)
        return ParsedDocument(
            text=text, metadata={"filename": filename, "pages": page_count, "format": "pdf"}
        )
