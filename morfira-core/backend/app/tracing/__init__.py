"""Sovereign, OTel-shaped span tracing stored in-house (no external collector)."""

from app.tracing.tracer import span, tracing_enabled

__all__ = ["span", "tracing_enabled"]
