"""K8: which version is running, and is there a newer one?

Port of the pattern from Morfira (`services/ops/update-check.ts`, Apps ADR 0048) — deliberately
the same procedure instead of a second one: both parts of the bundle are raised by **one**
`upgrade.sh`
and should report the same number.

Two properties that are not cosmetic:

* **The comparison is conservative.** If either side is not a semver — the default `dev`,
  a git SHA from `git describe --always` —, an update is **never** claimed. A false alarm in the
  operations panel costs more trust than a missed notice brings benefit.
* **An unreachable feed is not an error.** An on-prem installation often has no way to the
  outside, and the repo is private. The answer then carries `feed_error` and remains an answer —
  a 500 would topple the page on which everything else is shown too.
"""

from __future__ import annotations

import logging
import re
from typing import Any, TypedDict

import httpx

from app.core.config import get_config

logger = logging.getLogger(__name__)

FEED_TIMEOUT_S = 5.0
NOTES_MAX_CHARS = 4_000

_SEMVER_START = re.compile(r"^\d+(\.\d+)*($|[-+])")


class UpdateCheck(TypedDict):
    current: str
    latest: str | None
    update_available: bool
    notes: str | None
    published_at: str | None
    url: str | None
    feed_error: str | None
    #: ``UPDATE_FEED_URL=off``: not asked — neither "current" nor "disturbed".
    disabled: bool


def parse_version(raw: str) -> list[int] | None:
    """Version core as number groups; `None` means "not a semver"."""
    text = raw.strip().lstrip("vV")
    if not _SEMVER_START.match(text):
        return None
    core = re.split(r"[-+]", text)[0]
    return [int(part) for part in core.split(".")]


def is_newer_version(current: str, latest: str) -> bool:
    """Is `latest` newer than `current`? No semver on one side ⇒ always `False`."""
    cur = parse_version(current)
    nxt = parse_version(latest)
    if cur is None or nxt is None:
        return False
    for i in range(max(len(cur), len(nxt))):
        a = cur[i] if i < len(cur) else 0
        b = nxt[i] if i < len(nxt) else 0
        if b > a:
            return True
        if b < a:
            return False
    return False


def parse_release_feed(payload: Any) -> dict[str, str | None]:
    """GitHub-Release-Form (`tag_name`/`body`/`published_at`/`html_url`) tolerant auslesen."""
    if not isinstance(payload, dict):
        return {"latest": None, "notes": None, "published_at": None, "url": None}

    def text(key: str) -> str | None:
        value = payload.get(key)
        return value if isinstance(value, str) else None

    body = text("body")
    return {
        "latest": text("tag_name"),
        "notes": None if body is None else body[:NOTES_MAX_CHARS],
        "published_at": text("published_at"),
        "url": text("html_url"),
    }


#: This value of ``UPDATE_FEED_URL`` switches off the fetch (release check 2026-12, B9):
#: until then it could not be switched off, an instance without an outside network asked anyway.
FEED_OFF = "off"


def feed_disabled(url: str) -> bool:
    return url.strip().lower() == FEED_OFF


async def check_for_update() -> UpdateCheck:
    cfg = get_config()
    result: UpdateCheck = {
        "current": cfg.suite_version,
        "latest": None,
        "update_available": False,
        "notes": None,
        "published_at": None,
        "url": None,
        "feed_error": None,
        "disabled": False,
    }
    if feed_disabled(cfg.update_feed_url):
        result["disabled"] = True
        return result
    try:
        async with httpx.AsyncClient(timeout=FEED_TIMEOUT_S) as client:
            response = await client.get(
                cfg.update_feed_url, headers={"accept": "application/vnd.github+json"}
            )
        if response.status_code != 200:
            result["feed_error"] = f"Feed antwortete mit HTTP {response.status_code}"
            return result
        feed = parse_release_feed(response.json())
    except Exception as exc:  # unreachable, timeout, no JSON — all the same result
        logger.info("update feed not reachable: %s", exc)
        result["feed_error"] = f"Feed nicht erreichbar: {exc}"
        return result

    latest = feed["latest"]
    result["latest"] = latest
    result["notes"] = feed["notes"]
    result["published_at"] = feed["published_at"]
    result["url"] = feed["url"]
    result["update_available"] = latest is not None and is_newer_version(cfg.suite_version, latest)
    return result


def version_info() -> dict[str, str]:
    """Which version is running — without a feed fetch, hence always fast and offline-safe."""
    cfg = get_config()
    return {"version": cfg.suite_version, "environment": cfg.environment}
