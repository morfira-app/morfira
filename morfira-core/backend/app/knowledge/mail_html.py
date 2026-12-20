"""HTML of a mail as Markdown (ADR-090) — small, from the standard library, pure.

A mail needs less than a document: paragraphs, line breaks, bold and italic, lists, links,
headings, quotes, images from the mail itself. What goes beyond that (layout tables of
newsletters, fonts, colors) carries no meaning in a note — it is dropped, the text
stays. Images from foreign addresses are **not** loaded and not linked: A tracking pixel in a
newsletter should not report to anyone, when the note is read, that it is being read.
"""

from __future__ import annotations

import re
from html.parser import HTMLParser

#: Content that is never text.
_SKIP = {"head", "style", "script", "title", "xml", "template"}
_BLOCK = {"p", "div", "section", "article", "header", "footer", "table", "center", "address"}
_SAFE_LINK = re.compile(r"^(https?://|mailto:)", re.I)


class _Umsetzer(HTMLParser):
    def __init__(self, cid_names: dict[str, str]) -> None:
        super().__init__(convert_charrefs=True)
        self.cid_names = cid_names
        self.used_cids: set[str] = set()
        self.out: list[str] = []
        self.skip = 0
        self.pre = 0
        self.lists: list[list[int]] = []  # per level: [number] (0 = bullet list)
        self.link: str | None = None
        self.link_text_start = 0
        self.row: list[str] | None = None

    # ── Output ─────────────────────────────────────────────────────────────────────────────────

    def _text(self, s: str) -> None:
        if self.skip:
            return
        if self.row is not None:
            self.row[-1:] = [(self.row[-1] if self.row else "") + s]
            return
        self.out.append(s)

    def _bruch(self, n: int = 1) -> None:
        if self.skip:
            return
        if self.row is not None:
            self.row[-1:] = [(self.row[-1] if self.row else "") + " "]
            return
        self.out.append("\n" * n)

    # ── Tags ───────────────────────────────────────────────────────────────────────────────────

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = {k: (v or "") for k, v in attrs}
        if tag in _SKIP:
            self.skip += 1
        elif tag == "br":
            self._bruch()
        elif tag in _BLOCK or tag == "blockquote":
            self._bruch(2)
        elif re.fullmatch(r"h[1-6]", tag):
            self._bruch(2)
            self._text("#" * int(tag[1]) + " ")
        elif tag in ("b", "strong"):
            self._text("**")
        elif tag in ("i", "em"):
            self._text("*")
        elif tag in ("ul", "ol"):
            self.lists.append([1 if tag == "ol" else 0])
            self._bruch()
        elif tag == "li":
            self._bruch()
            tiefe = max(0, len(self.lists) - 1)
            nummer = self.lists[-1] if self.lists else [0]
            marke = f"{nummer[0]}." if nummer[0] else "-"
            if nummer[0]:
                nummer[0] += 1
            self._text("  " * tiefe + marke + " ")
        elif tag == "a":
            href = a.get("href", "").strip()
            self.link = href if _SAFE_LINK.match(href) else None
            if self.link:
                self._text("[")
        elif tag == "img":
            src = a.get("src", "").strip()
            if src.lower().startswith("cid:"):
                cid = src[4:].strip("<>")
                name = self.cid_names.get(cid)
                if name:
                    self.used_cids.add(cid)
                    self._text(f"![[{name}]]")
            # Foreign addresses: neither load nor link (tracking pixel).
        elif tag == "hr":
            self._bruch(2)
            self._text("---")
            self._bruch(2)
        elif tag == "pre":
            self.pre += 1
            self._bruch(2)
            self._text("```\n")
        elif tag == "tr":
            self.row = [""]
        elif tag in ("td", "th") and self.row is not None:
            self.row.append("")

    def handle_endtag(self, tag: str) -> None:
        if tag in _SKIP:
            self.skip = max(0, self.skip - 1)
        elif tag in _BLOCK or tag == "blockquote":
            self._bruch(2)
        elif re.fullmatch(r"h[1-6]", tag):
            self._bruch(2)
        elif tag in ("b", "strong"):
            self._text("**")
        elif tag in ("i", "em"):
            self._text("*")
        elif tag in ("ul", "ol"):
            if self.lists:
                self.lists.pop()
            self._bruch()
        elif tag == "a":
            if self.link:
                self._text(f"]({self.link})")
            self.link = None
        elif tag == "pre":
            self.pre = max(0, self.pre - 1)
            self._text("\n```")
            self._bruch(2)
        elif tag == "tr" and self.row is not None:
            zellen = [re.sub(r"\s+", " ", z).strip() for z in self.row]
            zellen = [z for z in zellen if z]
            self.row = None
            if zellen:
                self._bruch()
                self._text(" · ".join(zellen))
                self._bruch()

    def handle_data(self, data: str) -> None:
        if self.pre:
            self._text(data)
            return
        text = re.sub(r"\s+", " ", data)
        if text.strip() or (self.out and not self.out[-1].endswith((" ", "\n"))):
            self._text(text)


def html_to_markdown(html: str, cid_names: dict[str, str] | None = None) -> tuple[str, set[str]]:
    """Markdown from the HTML of a mail — and which embedded images (`cid:`) stand in it.

    `cid_names` maps the content ID of an attachment to its name in the note; an `<img
    src="cid:…">` becomes `![[Name]]`. Office remnants (`<o:p>`, conditional comments, `mso-`
    styles)
    carry no text and drop out by themselves."""
    umsetzer = _Umsetzer(cid_names or {})
    umsetzer.feed(html)
    umsetzer.close()
    roh = "".join(umsetzer.out)
    zeilen = [z.rstrip() for z in roh.replace("\r", "").split("\n")]
    # Whitespace at the start of a line means nothing in HTML (except in lists, which set it
    # themselves).
    zeilen = [z if re.match(r"^\s*(-|\d+\.) ", z) else z.lstrip() for z in zeilen]
    text = re.sub(r"\n{3,}", "\n\n", "\n".join(zeilen)).strip()
    text = text.replace("****", "").replace("**  **", " ")
    return text, umsetzer.used_cids
