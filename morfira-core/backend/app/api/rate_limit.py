"""Rate limiting with one group per router family.

Limits are runtime settings (changeable without restart). A limit of 0 disables the group.
New expensive routers get their own group instead of reusing one.

**What is counted is the principal, not the header (ADR-038).** Before, the bucket was formed from
the
header presented first — unchecked. A public setup with a random `X-API-Key` per
request thus got a fresh bucket per request, as did a valid bearer with a
random `X-Admin-Key` next to it; the limit never applied, and the dictionary of buckets grew without
end. Now **whoever was authenticated** counts (`request.state.actor_kind/actor_key`, set by
`require_api_key`/`require_admin_key` — the routers attach the auth *before* the limit), and whoever
arrives anonymously counts under their address. A header that nobody checked decides nothing.

**Behind an `act_as` key the human counts (ADR-056).** Apps addresses Core for the whole
workforce with *one* key; counted per key, the house shared one limit, and
one page load of the Knowledge app (10–12 requests) left a good ten calls per minute for everyone.
The
identity comes from `request.state.end_user` — set only for keys that may claim it;
the key remains part of the bucket.
"""

import time
from collections import deque

from fastapi import Request

from app.core.errors import ApiError
from app.db.settings_service import get_settings_service

_WINDOW_SECONDS = 60.0


class SlidingWindowLimiter:
    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = {}
        self._last_sweep = time.monotonic()

    def _sweep(self, now: float) -> None:
        """Remove buckets without a hit in the window — at most once per window.

        Without that, every caller that was ever there would keep its entry forever. The number of
        entries is thus limited to the callers of the last minute."""
        if now - self._last_sweep < _WINDOW_SECONDS:
            return
        self._last_sweep = now
        cutoff = now - _WINDOW_SECONDS
        stale = [bucket for bucket, hits in self._hits.items() if not hits or hits[-1] <= cutoff]
        for bucket in stale:
            del self._hits[bucket]

    def allow(self, bucket: str, limit: int) -> bool:
        now = time.monotonic()
        self._sweep(now)
        hits = self._hits.setdefault(bucket, deque())
        while hits and hits[0] <= now - _WINDOW_SECONDS:
            hits.popleft()
        if len(hits) >= limit:
            return False
        hits.append(now)
        return True

    def bucket_count(self) -> int:
        return len(self._hits)


_limiter = SlidingWindowLimiter()


def _caller_id(request: Request) -> str:
    """The authenticated principal, otherwise the client address (ADR-038) — and behind a
    key that speaks for humans, the human (ADR-056).

    `actor_kind`/`actor_key` are set only by the auth chain after a successful check — a
    presented but unchecked key (public setup) never arrives here.
    `end_user` likewise: `_apply_identity` takes `X-End-User` only from keys with `act_as`
    or `admin`. For all others it stays empty — a random header opens no bucket.
    """
    kind = getattr(request.state, "actor_kind", None)
    key = getattr(request.state, "actor_key", None)
    if kind and key:
        end_user = getattr(request.state, "end_user", None)
        return f"{kind}:{key}|user:{end_user}" if end_user else f"{kind}:{key}"
    return f"ip:{request.client.host if request.client else 'unknown'}"


def enforce_rate_limit(request: Request, group: str, limit: int) -> None:
    """Direct enforcement for dynamic groups (e.g. per-setup limits)."""
    if limit <= 0:
        return
    bucket = f"{group}:{_caller_id(request)}"
    if not _limiter.allow(bucket, limit):
        raise ApiError(429, "RATE_LIMITED", f"Rate limit exceeded ({limit}/min)")


def rate_limit(group: str, setting_key: str, fallback: int):
    """Create a dependency limiting requests per minute for a router family.

    Must be in `dependencies` **behind** the auth dependency, otherwise it does not know the
    principal yet and counts by address."""

    async def dependency(request: Request) -> None:
        enforce_rate_limit(request, group, get_settings_service().get_int(setting_key, fallback))

    return dependency


def reset_limiter() -> None:
    global _limiter
    _limiter = SlidingWindowLimiter()


def get_limiter() -> SlidingWindowLimiter:
    return _limiter
