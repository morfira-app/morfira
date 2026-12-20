"""K6: rewrite the existing data to a new `ENCRYPTION_KEY`.

A Fernet token does not reveal which key it was created with. "Already re-keyed?"
therefore **cannot be read off** — and that is exactly why the run is built so that the question
need not be asked: `MultiFernet.rotate` decrypts with any known
key and encrypts with the current one. Running it twice does no harm, an
aborted run is simply repeated.

**Exactly three columns** carry ciphertexts (verified against the `get_crypto()` callers):
`llm_models.api_key_encrypted`, `data_sources.secret_encrypted`, `mcp_servers.auth_encrypted`.
`api_keys.key_hash` is a SHA-256 hash, not a ciphertext — a key rotation does not touch the
API keys.

**What happens to a row that cannot be opened with any key:** it is counted and
**reported**, not skipped and not overwritten. A run that silently leaves rows behind
that nobody can decrypt anymore is worse than one that fails — the
operator must learn that a secret is lost while they still have the old environment.
"""

from __future__ import annotations

import logging
from typing import Any

from sqlalchemy import select

from app.core.crypto import get_crypto
from app.db.database import get_session_factory
from app.db.models import DataSource, LlmModel, McpServer, NotificationChannel, Plugin

logger = logging.getLogger(__name__)

#: (model, column, descriptive name) — the one list that the guard also checks against.
VERSCHLUESSELTE_SPALTEN: list[tuple[Any, str, str]] = [
    (LlmModel, "api_key_encrypted", "llm_models.api_key_encrypted"),
    (DataSource, "secret_encrypted", "data_sources.secret_encrypted"),
    (McpServer, "auth_encrypted", "mcp_servers.auth_encrypted"),
    # K7, phase 0: the three columns that previously carried plain text. This list's guard
    # demanded them as soon as they came about — without it they would have stayed on the old key
    # at the next key change, unnoticed until the old one was removed.
    (McpServer, "env_secret_encrypted", "mcp_servers.env_secret_encrypted"),
    (NotificationChannel, "secret_encrypted", "notification_channels.secret_encrypted"),
    (Plugin, "secret_encrypted", "plugins.secret_encrypted"),
]


async def reencrypt_all() -> dict[str, Any]:
    """Rewrite every ciphertext to the current key."""
    crypto = get_crypto()
    umgeschrieben: dict[str, int] = {}
    unlesbar: list[str] = []

    for modell, spalte, name in VERSCHLUESSELTE_SPALTEN:
        anzahl = 0
        async with get_session_factory()() as session:
            zeilen = (
                (await session.execute(select(modell).where(getattr(modell, spalte).is_not(None))))
                .scalars()
                .all()
            )
            for zeile in zeilen:
                alt = getattr(zeile, spalte)
                if not alt:
                    continue
                try:
                    setattr(zeile, spalte, crypto.rotate(alt))
                    anzahl += 1
                except Exception as exc:
                    # Do not overwrite and do not keep quiet: this row cannot be opened
                    # with any known key.
                    unlesbar.append(f"{name} #{zeile.id}: {type(exc).__name__}")
                    logger.error("re-encrypt failed for %s #%s", name, zeile.id, exc_info=True)
            await session.commit()
        umgeschrieben[name] = anzahl

    # The registries hold decrypted values in memory — after rewriting they are
    # not wrong, but the ciphertexts underneath are new; reloading is more honest.
    try:
        from app.llm.model_registry import get_model_registry

        get_model_registry().invalidate()
    except Exception:  # pragma: no cover - registry not initialized yet
        logger.warning("model registry could not be invalidated", exc_info=True)

    return {
        "rotated": umgeschrieben,
        "rotated_total": sum(umgeschrieben.values()),
        "unreadable": unlesbar,
        "rotating": crypto.rotating,
    }
