"""Span tracer: records the internal steps of a request as an OTel-shaped span tree, in-house.

A request's spans link via trace_id / parent_id (propagated through ``contextvars``, so nested
``async with span(...)`` calls nest automatically). Stored in the ``spans`` table — sovereign, no
external collector; the OpenTelemetry-compatible shape keeps an OTLP export additive.

Opt-in via the ``tracing_enabled`` setting; when off the context manager is a cheap no-op (no DB
writes). Tracing never breaks a request — a persist failure is logged and swallowed."""

import logging
import time
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from contextvars import ContextVar
from typing import Any

from app.db.database import get_session_factory
from app.db.models import Span as SpanRow
from app.db.settings_service import get_settings_service

logger = logging.getLogger(__name__)

# The caller's correlation id (``X-Request-Id``), set by the request middleware. It is written as
# an attribute on the ROOT span so a trace can be found from the other side of the seam: Morfira
# Apps mints the id, Core owns the trace, and until now neither knew the other's key — the only
# link was the wall clock (morfira-apps ADR 0144, Core ADR 0035).
_inbound_request_id: ContextVar[str | None] = ContextVar("inbound_request_id", default=None)
_current_trace: ContextVar[uuid.UUID | None] = ContextVar("current_trace", default=None)
_current_span: ContextVar[uuid.UUID | None] = ContextVar("current_span", default=None)
# Spans of the in-flight trace, collected on the root for an optional OTLP batch export.
_trace_spans: ContextVar[list[dict[str, Any]] | None] = ContextVar("trace_spans", default=None)


class _NoopSpan:
    def set(self, key: str, value: Any) -> None: ...

    def error(self, message: str) -> None: ...


class _Span:
    def __init__(self, attributes: dict[str, Any]) -> None:
        self.attributes = attributes
        self.status = "ok"

    def set(self, key: str, value: Any) -> None:
        self.attributes[key] = value

    def error(self, message: str) -> None:
        self.status = "error"
        self.attributes["error"] = message


_NOOP = _NoopSpan()


def set_inbound_request_id(request_id: str | None) -> None:
    """Remember the caller's correlation id for the duration of this request."""
    _inbound_request_id.set(request_id)


def inbound_request_id() -> str | None:
    return _inbound_request_id.get()


def tracing_enabled() -> bool:
    return get_settings_service().get_bool("tracing_enabled", False)


@asynccontextmanager
async def span(name: str, kind: str = "internal", **attributes: Any) -> AsyncIterator[Any]:
    """Record a span around the wrapped work; nested spans link to it automatically."""
    if not tracing_enabled():
        yield _NOOP
        return

    parent_id = _current_span.get()
    trace_id = _current_trace.get()
    is_root = trace_id is None
    if trace_id is None:
        trace_id = uuid.uuid4()
    span_id = uuid.uuid4()
    record = _Span(dict(attributes))
    if is_root:
        # Only on the root: the id belongs to the request, not to every step inside it.
        caller_id = _inbound_request_id.get()
        if caller_id:
            record.set("request_id", caller_id)
    start_ns = time.time_ns()

    trace_token = _current_trace.set(trace_id) if is_root else None
    span_token = _current_span.set(span_id)
    spans_token = _trace_spans.set([]) if is_root else None
    collector = _trace_spans.get()
    try:
        yield record
    except Exception as exc:
        record.error(str(exc))
        raise
    finally:
        end_ns = time.time_ns()
        duration_ms = (end_ns - start_ns) // 1_000_000
        _current_span.reset(span_token)
        await _persist(span_id, trace_id, parent_id, name, kind, record, duration_ms)
        if collector is not None:
            collector.append(
                {
                    "trace_id": trace_id,
                    "span_id": span_id,
                    "parent_id": parent_id,
                    "name": name,
                    "kind": kind,
                    "status": record.status,
                    "attributes": dict(record.attributes),
                    "start_unix_nano": start_ns,
                    "end_unix_nano": end_ns,
                }
            )
        if is_root:
            if trace_token is not None:
                _current_trace.reset(trace_token)
            await _export(collector)
            if spans_token is not None:
                _trace_spans.reset(spans_token)


async def _export(spans: list[dict[str, Any]] | None) -> None:
    """Best-effort OTLP batch export of a finished trace when an endpoint is configured."""
    if not spans:
        return
    endpoint = get_settings_service().get_str("tracing_otlp_endpoint", "")
    if not endpoint:
        return
    from app.tracing import otlp

    await otlp.export_spans(endpoint, spans)


async def _persist(
    span_id: uuid.UUID,
    trace_id: uuid.UUID,
    parent_id: uuid.UUID | None,
    name: str,
    kind: str,
    record: _Span,
    duration_ms: int,
) -> None:
    try:
        async with get_session_factory()() as session:
            session.add(
                SpanRow(
                    id=span_id,
                    trace_id=trace_id,
                    parent_id=parent_id,
                    name=name,
                    kind=kind,
                    status=record.status,
                    attributes=record.attributes,
                    duration_ms=duration_ms,
                )
            )
            await session.commit()
    except Exception:  # tracing must never break the traced request
        logger.warning("failed to persist span %r", name, exc_info=True)
