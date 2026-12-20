"""First-party parser plugin: Markdown files (treated as structured text)."""

from pathlib import Path

from app.pluginkernel.contracts import ParsedDocument, ParserPlugin

MARKDOWN_EXTENSIONS = {".md", ".markdown"}


class MarkdownParser(ParserPlugin):
    def supports(self, mime_type: str | None, filename: str) -> bool:
        if mime_type == "text/markdown":
            return True
        return Path(filename).suffix.lower() in MARKDOWN_EXTENSIONS

    async def parse(
        self, content: bytes, filename: str, mime_type: str | None = None
    ) -> ParsedDocument:
        text = content.decode("utf-8", errors="replace")
        return ParsedDocument(
            text=text,
            metadata={"filename": filename, "format": "markdown", "characters": len(text)},
        )
