"""Evernote's ENML (an XHTML dialect) as Markdown (Core ADR-082, phase 6b).

With the standard library (``html.parser``) instead of another dependency: ENML is a
small, fixed vocabulary — paragraphs, headings, emphasis, lists, tables, links, tasks
(``<en-todo>``) and embedded attachments (``<en-media hash=…>``). What is not translated here
(colors, fonts, alignment) is design, not content; the text stays.

The conversion works with a stack of buffers: A link, a list item, a cell or
a quote collects its text until it ends, and then assembles it. That way no Markdown arises
whose brackets or prefixes lie apart.
"""

import re
from collections.abc import Callable
from html.parser import HTMLParser

_BLOCKS = {"p", "div", "section", "article", "header", "footer", "center"}
_INLINE = {"b": "**", "strong": "**", "i": "*", "em": "*", "s": "~~", "strike": "~~", "del": "~~"}


class _Enml(HTMLParser):
    def __init__(self, media: Callable[[str, str], str]) -> None:
        super().__init__(convert_charrefs=True)
        self._media = media
        self._buffers: list[list[str]] = [[]]
        self._links: list[str] = []
        self._lists: list[str] = []
        self._pre = 0
        self._rows: list[list[str]] = []
        self._cells: list[str] | None = None

    # --- Buffers ---------------------------------------------------------------------------------

    def _write(self, text: str) -> None:
        self._buffers[-1].append(text)

    def _push(self) -> None:
        self._buffers.append([])

    def _pop(self) -> str:
        return "".join(self._buffers.pop())

    def _newline(self, count: int = 1) -> None:
        current = "".join(self._buffers[-1])
        trailing = len(current) - len(current.rstrip("\n"))
        if current.strip() and trailing < count:
            self._write("\n" * (count - trailing))

    # --- Tags -----------------------------------------------------------------------------------

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = {k: v or "" for k, v in attrs}
        if tag in _BLOCKS:
            self._newline()
        elif tag == "br":
            self._write("\n")
        elif tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self._newline(2)
            self._write("#" * int(tag[1]) + " ")
        elif tag in _INLINE:
            self._write(_INLINE[tag])
        elif tag == "code" and not self._pre:
            self._write("`")
        elif tag == "pre":
            self._newline(2)
            self._write("```\n")
            self._pre += 1
        elif tag == "a":
            self._links.append(a.get("href", ""))
            self._push()
        elif tag in ("ul", "ol"):
            self._newline()
            self._lists.append(tag)
        elif tag == "li":
            self._newline()
            depth = max(len(self._lists) - 1, 0)
            bullet = "1. " if self._lists and self._lists[-1] == "ol" else "- "
            self._write("  " * depth + bullet)
        elif tag == "en-todo":
            line = "".join(self._buffers[-1]).rsplit("\n", 1)[-1]
            prefix = "" if line.strip() in ("-", "1.") or line.endswith(("- ", ". ")) else "- "
            self._write(f"{prefix}[{'x' if a.get('checked') == 'true' else ' '}] ")
        elif tag == "en-media":
            self._write(self._media(a.get("hash", ""), a.get("type", "")))
        elif tag == "hr":
            self._newline(2)
            self._write("---\n\n")
        elif tag == "blockquote":
            self._newline(2)
            self._push()
        elif tag == "tr":
            self._cells = []
        elif tag in ("td", "th"):
            self._push()

    def handle_endtag(self, tag: str) -> None:
        if tag in _BLOCKS:
            self._newline()
        elif tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self._newline(2)
        elif tag in _INLINE:
            self._write(_INLINE[tag])
        elif tag == "code" and not self._pre:
            self._write("`")
        elif tag == "pre" and self._pre:
            self._pre -= 1
            self._newline()
            self._write("```\n\n")
        elif tag == "a" and self._links:
            text, href = self._pop().strip(), self._links.pop()
            if href and not href.startswith("evernote:"):
                self._write(f"[{text or href}]({href})")
            else:
                self._write(text)
        elif tag in ("ul", "ol") and self._lists:
            self._lists.pop()
            # After the outermost list a blank line — otherwise the next line would in Markdown
            # still belong to the last item.
            self._newline(1 if self._lists else 2)
        elif tag == "blockquote" and len(self._buffers) > 1:
            inner = self._pop().strip("\n")
            self._write("\n".join(f"> {line}" if line else ">" for line in inner.split("\n")))
            self._write("\n\n")
        elif tag in ("td", "th") and len(self._buffers) > 1:
            cell = " ".join(self._pop().split()).replace("|", "\\|")
            if self._cells is not None:
                self._cells.append(cell)
        elif tag == "tr" and self._cells is not None:
            self._rows.append(self._cells)
            self._cells = None
        elif tag == "table":
            self._flush_table()

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.handle_starttag(tag, attrs)

    def handle_data(self, data: str) -> None:
        if self._pre:
            self._write(data)
            return
        text = re.sub(r"\s+", " ", data)
        current = "".join(self._buffers[-1])
        if not current or current.endswith(("\n", " ")):
            text = text.lstrip()
        self._write(text)

    def _flush_table(self) -> None:
        rows, self._rows = self._rows, []
        if not rows:
            return
        width = max(len(r) for r in rows)
        lines = ["| " + " | ".join(r + [""] * (width - len(r))) + " |" for r in rows]
        lines.insert(1, "|" + " --- |" * width)
        self._newline(2)
        self._write("\n".join(lines) + "\n\n")

    def result(self) -> str:
        text = "".join(self._buffers[0])
        text = "\n".join(line.rstrip() for line in text.split("\n"))
        return re.sub(r"\n{3,}", "\n\n", text).strip() + "\n"


def enml_to_markdown(enml: str, media: Callable[[str, str], str]) -> str:
    """ENML as Markdown. ``media(hash, mime)`` returns what stands at the place of an attachment."""
    parser = _Enml(media)
    parser.feed(enml)
    parser.close()
    return parser.result()
