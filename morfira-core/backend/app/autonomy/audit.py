"""Structured, failure-tolerant audit logging (logger `core.audit`).

Audit failures never break the business action."""

import json
import logging
from typing import Any

logger = logging.getLogger("core.audit")


def audit(event: str, **fields: Any) -> None:
    try:
        logger.info(json.dumps({"event": event, **fields}, ensure_ascii=False, default=str))
    except Exception:
        logging.getLogger(__name__).warning("audit logging failed for %r", event)
