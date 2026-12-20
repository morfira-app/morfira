"""Merge plaintext configuration and encrypted credentials (K7, phase 0).

Four objects carry a JSON configuration in which **parts** are secret: data sources,
MCP servers, notification channels and plugins. The answer to that has always been with the
data sources and only there: a visible ``config`` next to an encrypted
``secret_encrypted``, merged on use.

**Why not simply encrypt the whole field.** That would be the shorter way and the worse one.
A plugin configuration usually carries settings that an operator must be able to see and change;
the credentials are the exception. Whoever encrypts everything takes away their insight into their
own setup, to solve a problem that concerns few keys — and moves the
question “what did I actually set up here?” into a form that shows nothing anymore.

**The secret part wins.** If the same key is in both, the encrypted one counts: otherwise
a value accidentally left in plaintext could overwrite the carefully protected one —
that is, exactly the error that the separation is meant to prevent.
"""

from __future__ import annotations

import json
import logging
from typing import Any

from app.core.crypto import get_crypto

logger = logging.getLogger(__name__)


def effective_config(config: dict[str, Any] | None, secret_encrypted: str | None) -> dict[str, Any]:
    """What the recipient sees: plaintext plus decrypted credentials.

    The caller (plugin, notifier, MCP connector) has no access to the crypto layer and
    should not have any — it gets an ordinary dict.

    An unreadable secret part is **logged loudly and skipped**, not passed through: after
    a key change without re-encryption (ADR-031) it would be undecipherable, and a
    configuration with a ciphertext as password fails only at the recipient — with an
    error message that explains nothing.
    """
    merged = dict(config or {})
    if not secret_encrypted:
        return merged
    try:
        secret = json.loads(get_crypto().decrypt(secret_encrypted))
    except Exception:
        logger.error(
            "encrypted configuration part is unreadable — it is left out. "
            "After changing ENCRYPTION_KEY: run /admin/operations/reencrypt.",
            exc_info=True,
        )
        return merged
    if isinstance(secret, dict):
        merged.update(secret)
    return merged


def encrypt_secret(secret: dict[str, Any] | None) -> str | None:
    """Encrypt the secret part for storage; an empty dict deletes it."""
    if not secret:
        return None
    return get_crypto().encrypt(json.dumps(secret))
