"""First-party parser plugin: plain text files (reference implementation)."""

from pathlib import Path

from app.pluginkernel.contracts import ParsedDocument, ParserPlugin

TEXT_EXTENSIONS = {".txt", ".text", ".log"}


class PlaintextParser(ParserPlugin):
    def supports(self, mime_type: str | None, filename: str) -> bool:
        if mime_type is not None and mime_type.startswith("text/"):
            return True
        return Path(filename).suffix.lower() in TEXT_EXTENSIONS

    async def parse(
        self, content: bytes, filename: str, mime_type: str | None = None
    ) -> ParsedDocument:
        text = content.decode("utf-8", errors="replace")
        return ParsedDocument(
            text=text,
            metadata={"filename": filename, "characters": len(text)},
        )
