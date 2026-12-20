"""First-party data source plugin: scan a directory for documents.

Config: {"path": "/data/docs", "extensions": [".txt", ".md", ".pdf"]}"""

import asyncio
import mimetypes
from pathlib import Path
from typing import Any

from app.pluginkernel.contracts import DataSourcePlugin, RawDocument, SourceItem

DEFAULT_EXTENSIONS = (".txt", ".text", ".log", ".md", ".markdown", ".pdf")


class FilesystemScan(DataSourcePlugin):
    def _root(self, config: dict[str, Any]) -> Path:
        path = config.get("path")
        if not path:
            raise ValueError("data source config requires 'path'")
        return Path(path)

    async def discover(self, config: dict[str, Any]) -> list[SourceItem]:
        root = self._root(config)
        extensions = {e.lower() for e in config.get("extensions", DEFAULT_EXTENSIONS)}

        def _walk() -> list[SourceItem]:
            if not root.is_dir():
                return []
            items = []
            for path in sorted(root.rglob("*")):
                if path.is_file() and path.suffix.lower() in extensions:
                    stat = path.stat()
                    items.append(
                        SourceItem(
                            uri=str(path),
                            metadata={"mtime": stat.st_mtime, "size": stat.st_size},
                        )
                    )
            return items

        return await asyncio.to_thread(_walk)

    async def fetch(self, item: SourceItem, config: dict[str, Any]) -> RawDocument:
        path = Path(item.uri)
        content = await asyncio.to_thread(path.read_bytes)
        mime_type, _ = mimetypes.guess_type(path.name)
        return RawDocument(content=content, filename=path.name, mime_type=mime_type)
