"""Operating state beyond the database (K1).

`/admin/health` checked a DB ping and the error rate of the last hour — nothing else. A
dead LLM backend, a crashed background loop, a full disk and a migration that was not
applied left the banner **green**. Exactly the four things for which an operator
without an IT department would look.

Design: a list of independent checks, each with `status` (`ok` · `warn` · `fail` · `skipped`)
and a message key plus the raw values (`data`) from which the apps' frontend formulates the
sentence in the person's language; `detail` stays as an English fallback (and for logs).
Three properties keep them honest:

* **A check that cannot run is `skipped`, not `ok`.** Without a configured embedder
  there is nothing to reach — reporting that as "in order" would be a claim about something
  that was not checked.
* **No check may topple the status.** Each catches its exceptions and becomes `fail` with a
  reason. An operations page that fails on the operations problem itself is worthless.
* **Network checks cost time**, so they run side by side (`asyncio.gather`) and only on
  request — the dashboard banner (`monitoring_service.health`) stays cheap. For Morfira
  (ADR-072) they sit in a cache: the status answers immediately with the last
  result and triggers a new probe in the background at most every `NETZPROBE_ABSTAND_S`.
"""

from __future__ import annotations

import asyncio
import logging
import shutil
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal, cast

from app.core import scheduler_state
from app.db.settings_service import get_settings_service

logger = logging.getLogger(__name__)

Status = Literal["ok", "warn", "fail", "skipped"]

# From here on the disk space is reported. Figures from operation: below 10 % a
# Postgres backup becomes unsafe, below 5 % the trouble with the WAL begins.
DISK_WARN_PERCENT = 10.0
DISK_FAIL_PERCENT = 5.0

# A loop counts as hanging if it has clearly overrun its interval. Factor 3 plus
# a margin, so that a slow tick does not trigger a false alarm — a guard with false alarms gets
# switched off.
TICK_TOLERANZ_FAKTOR = 3
TICK_TOLERANZ_ZUSCHLAG_S = 60

# Every probe is a real network call. With many models the status would otherwise become slower than
# the patience of whoever calls it; what lies above is reported as unchecked.
MAX_MODELL_PROBEN = 8

# Network probes for Morfira (ADR-072, spike V3): at most one per quarter hour — the cycle in which
# Morfira's operations alarm asks anyway (Apps ADR 0460). A result is thereby never older than one
# alarm round plus one probe. The probe itself took 1.5 s on the test stack; an unreachable
# host holds it up until the deadline, so it never runs in the status call itself.
NETZPROBE_ABSTAND_S = 15 * 60
NETZPROBE_FRIST_S = 60.0
NETZPROBEN = ("embedder", "llm")


@dataclass
class Check:
    name: str
    status: Status
    detail: str
    data: dict[str, Any] | None = None
    # Message key: unique across all checks and listed in the apps' language files under
    # `betriebsCheck.detail.core.<key>` (guarded by `test_betrieb_schluessel_texte.py`).
    key: str | None = None


def _check(name: str, status: Status, detail: str, *, key: str | None = None, **data: Any) -> Check:
    """`detail` is the English fallback sentence; `key` + `data` let the frontend translate it.
    Every value the sentence needs goes into `data` as a raw value (numbers unformatted)."""
    return Check(name=name, status=status, detail=detail, data=data or None, key=key)


def _kurz(c: Check) -> dict[str, Any]:
    """One check as the apps get it: key and raw values included."""
    out: dict[str, Any] = {"name": c.name, "status": c.status, "detail": c.detail}
    if c.key is not None:
        out["key"] = c.key
    if c.data is not None:
        out["data"] = c.data
    return out


# --- Platte ---------------------------------------------------------------------------


def pruefe_platte(pfad: str = "/") -> Check:
    try:
        usage = shutil.disk_usage(pfad)
    except Exception as exc:
        return _check(
            "disk",
            "fail",
            f"Disk space could not be determined: {exc}",
            key="diskUnreadable",
            error=str(exc),
        )

    frei_prozent = round(usage.free / usage.total * 100, 1) if usage.total else 0.0
    frei_gb = round(usage.free / 1024**3, 1)
    status: Status = "ok"
    if frei_prozent < DISK_FAIL_PERCENT:
        status = "fail"
    elif frei_prozent < DISK_WARN_PERCENT:
        status = "warn"
    return _check(
        "disk",
        status,
        f"{frei_gb} GB free ({frei_prozent} %)",
        key="diskFree",
        free_bytes=usage.free,
        total_bytes=usage.total,
        free_gb=usage.free / 1024**3,
        free_percent=frei_prozent,
        path=pfad,
    )


# --- Datei-Ablage ------------------------------------------------------------------------


def pruefe_ablage() -> Check:
    """May Core write into its attachment storage? Create a test file and delete it again.

    Introduced after on the instance an attachment **could never** be saved without anyone
    seeing it: the volume belonged to root, Core runs without root (2026-10-05). Having a volume is
    not the same as being allowed to write into it. Only for local storage — another target
    (e.g. S3) checks itself."""
    settings = get_settings_service()
    if (settings.get_str("attachment_store", "local") or "local") != "local":
        return _check(
            "attachments",
            "skipped",
            "Attachments are not stored on disk",
            key="attachmentsNotOnDisk",
        )
    root = Path(settings.get_str("attachment_dir", "") or "./data/attachments")
    probe = root / ".schreibprobe"
    try:
        root.mkdir(parents=True, exist_ok=True)
        probe.write_bytes(b"ok")
        probe.unlink()
    except OSError as exc:
        return _check(
            "attachments",
            "fail",
            f"Attachments cannot be saved: {exc.strerror or exc}",
            key="attachmentsNotWritable",
            error=str(exc.strerror or exc),
            path=str(root),
        )
    return _check(
        "attachments",
        "ok",
        "Attachment storage is writable",
        key="attachmentsWritable",
        path=str(root),
    )


# --- Hintergrund-Schleifen ------------------------------------------------------------

# Loop → setting from which its interval comes, and its unit.
SCHLEIFEN: dict[str, tuple[str, int, int]] = {
    # name: (setting, default, sekunden_je_einheit)
    "sync": ("sync_scheduler_interval_s", 300, 1),
    "heartbeat": ("heartbeat_tick_s", 60, 1),
    "cleanup": ("cleanup_interval_hours", 24, 3600),
}


def pruefe_schleifen() -> Check:
    settings = get_settings_service()
    ticks = scheduler_state.snapshot()
    now = datetime.now(UTC)

    zustand: dict[str, Any] = {}
    haengend: list[str] = []
    for name, (setting, default, faktor) in SCHLEIFEN.items():
        intervall_s = max(settings.get_int(setting, default), 1) * faktor
        if intervall_s <= 0:
            zustand[name] = {"enabled": False}
            continue
        eintrag = ticks.get(name)
        if eintrag is None:
            # No tick yet: at startup that is normal (the first round is ahead), after
            # a tolerance it is a warning sign. Without a start time this cannot be
            # told apart here — so `unknown` instead of an alarm that nobody can classify.
            zustand[name] = {"enabled": True, "last_tick_at": None, "ticks": 0}
            continue
        alter_s = (now - eintrag.last_tick_at).total_seconds()
        grenze = intervall_s * TICK_TOLERANZ_FAKTOR + TICK_TOLERANZ_ZUSCHLAG_S
        ok = alter_s <= grenze
        if not ok:
            haengend.append(name)
        zustand[name] = {
            "enabled": True,
            "last_tick_at": eintrag.last_tick_at.isoformat(),
            "ticks": eintrag.ticks,
            "age_s": round(alter_s),
            "interval_s": intervall_s,
            "healthy": ok,
        }

    if haengend:
        return _check(
            "schedulers",
            "fail",
            f"Background loop overdue: {', '.join(sorted(haengend))}",
            key="schedulersOverdue",
            names=", ".join(sorted(haengend)),
            loops=zustand,
        )
    ohne_tick = [n for n, z in zustand.items() if z.get("enabled") and not z.get("ticks")]
    if ohne_tick:
        return _check(
            "schedulers",
            "warn",
            f"No sign of life yet from: {', '.join(sorted(ohne_tick))} (normal after a restart)",
            key="schedulersNoTickYet",
            names=", ".join(sorted(ohne_tick)),
            loops=zustand,
        )
    return _check(
        "schedulers",
        "ok",
        "All background loops are ticking",
        key="schedulersAllTicking",
        loops=zustand,
    )


# --- Migrationen ----------------------------------------------------------------------


async def pruefe_migrationen() -> Check:
    """Is the database at the state this code expects?

    Alembic runs at startup (`auto_migrate`), but **nobody** ever read `alembic_version` or
    compared against `head`. If an image runs against a database whose migration did not go
    through — `auto_migrate` switched off, failed run —, that shows up as a puzzling
    column error somewhere deep in operation instead of as a clear statement in one place.
    """
    from app.core.config import get_config

    cfg = get_config()
    # Under SQLite the schema comes from `create_all`, not from Alembic (`db/database.py`).
    # Where Alembic does not run, there can be no backlog either — reporting that as `fail` would be
    # a false alarm, and a guard with false alarms gets switched off.
    if "sqlite" in cfg.database_url:
        return _check(
            "migrations",
            "skipped",
            "SQLite - schema without Alembic (create_all)",
            key="migrationsSqlite",
        )

    try:
        head = await asyncio.to_thread(_erwarteter_stand)
        current = await _tatsaechlicher_stand(cfg.db_schema)
    except Exception as exc:
        logger.warning("migration check failed", exc_info=True)
        return _check(
            "migrations",
            "fail",
            f"Migration state could not be determined: {exc}",
            key="migrationsUnreadable",
            error=str(exc),
        )

    if current == head:
        return _check(
            "migrations",
            "ok",
            f"Database at revision {head}",
            key="migrationsAtHead",
            current=current,
            head=head,
        )
    if not current:
        return _check(
            "migrations",
            "fail",
            f"Database is empty, expected revision {head}",
            key="migrationsEmpty",
            current=current,
            head=head,
        )
    return _check(
        "migrations",
        "fail",
        f"Database is at revision {current}, expected {head}",
        key="migrationsBehind",
        current=current,
        head=head,
    )


def _erwarteter_stand() -> str | None:
    """The highest revision in the file system. Synchronous and close to the file system — hence in
    the thread."""
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    backend_dir = Path(__file__).resolve().parents[2]
    alembic_cfg = Config(str(backend_dir / "alembic.ini"))
    # Must be set as in `_run_migrations_sync`: without it Alembic searches relative to the
    # working directory and finds not a single revision in the container.
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    return ScriptDirectory.from_config(alembic_cfg).get_current_head()


async def _tatsaechlicher_stand(db_schema: str) -> str | None:
    """What is in `alembic_version` — via the **existing** engine.

    Opening a second, synchronous engine was the obvious way and the wrong one: the
    application runs `postgresql+asyncpg`, and without the driver name SQLAlchemy looks for
    `psycopg2` —
    which is not in the image and has no business there. The live answer read
    literally "No module named 'psycopg2'". `run_sync` borrows the existing
    connection instead.
    """
    from alembic.runtime.migration import MigrationContext

    from app.db.database import get_engine

    def lesen(conn: Any) -> str | None:
        return MigrationContext.configure(
            conn, opts={"version_table_schema": db_schema}
        ).get_current_revision()

    async with get_engine().connect() as conn:
        return await conn.run_sync(lesen)


# --- Embedder and language model ------------------------------------------------------


async def pruefe_embedder() -> Check:
    """Really address every **actually used** embedder once.

    A global "the one" embedder does not exist: it hangs on each collection
    (`collections.embedder_plugin`, ADR-022) — **with its options**. Sending those along is
    no refinement: with empty options the probe answered live "embedder option 'model' is
    required", that is a false alarm about an embedder that runs flawlessly. Checking is therefore
    per
    **combination** of plugin and options, each only once.

    The probe code has existed since ADR-022 (`probe_embedder`); it was just never reachable from
    the
    operations status, only in the collection context.
    """
    try:
        from sqlalchemy import select

        from app.db.database import get_session_factory
        from app.db.models import Collection
        from app.knowledge.migration import probe_embedder

        async with get_session_factory()() as session:
            zeilen = (
                await session.execute(
                    select(Collection.embedder_plugin, Collection.embedder_options)
                )
            ).all()

        # Check the same combination only once — ten collections on the same embedder are
        # one call, not ten.
        kombis: dict[str, dict[str, Any]] = {}
        for plugin, options in zeilen:
            if not plugin:
                continue
            kombis.setdefault(
                f"{plugin}|{sorted((options or {}).items())}",
                {"plugin": plugin, "options": options or {}},
            )
        if not kombis:
            return _check(
                "embedder", "skipped", "No knowledge base created", key="embedderNoCollections"
            )

        werte = list(kombis.values())
        ergebnisse = await asyncio.gather(
            *(probe_embedder(k["plugin"], k["options"]) for k in werte), return_exceptions=True
        )
        kaputt = [
            f"{k['plugin']}: {type(r).__name__}: {r}"[:160]
            for k, r in zip(werte, ergebnisse, strict=True)
            if isinstance(r, BaseException)
        ]
        plugins = sorted({k["plugin"] for k in werte})
        if kaputt:
            return _check(
                "embedder",
                "fail",
                "; ".join(kaputt),
                key="embedderFailed",
                errors="; ".join(kaputt),
                plugins=plugins,
            )
        return _check(
            "embedder",
            "ok",
            f"{', '.join(plugins)} responding",
            key="embedderOk",
            names=", ".join(plugins),
            plugins=plugins,
        )
    except Exception as exc:
        return _check(
            "embedder",
            "fail",
            f"{type(exc).__name__}: {exc}"[:200],
            key="embedderError",
            error=f"{type(exc).__name__}: {exc}"[:200],
        )


async def pruefe_modelle() -> Check:
    """Is every **active** model reachable — without letting it answer (ADR-072)?

    A "default model" as a setting does not exist — which model comes into play is decided by
    the setup. The set the installation relies on is therefore the active models.

    Until ADR-072 the same probe ran here as for the "Testen" (test) button (K2): "ping" with
    `max_tokens=1`, a
    real language call per model that no counting point books — bearable for a page that an
    admin opens, not for a status that Morfira fetches every quarter hour. Now the
    plugin asks the provider's model list (`factory.probe_reachable`); what a provider cannot
    say this way appears as unchecked, never as in order. With many models the cap: what
    lies above is honestly reported as unchecked instead of silently left out.
    """
    try:
        from sqlalchemy import select

        from app.db.database import get_session_factory
        from app.db.models import LlmModel
        from app.llm.factory import probe_reachable

        async with get_session_factory()() as session:
            namen = list(
                (
                    await session.execute(
                        select(LlmModel.name).where(LlmModel.active).order_by(LlmModel.name)
                    )
                )
                .scalars()
                .all()
            )
        if not namen:
            return _check("llm", "skipped", "No active model created", key="llmNoModel")

        gekappt = len(namen) > MAX_MODELL_PROBEN
        gepruefte = namen[:MAX_MODELL_PROBEN]
        ergebnisse = await asyncio.gather(
            *(probe_reachable(name) for name in gepruefte), return_exceptions=True
        )

        kaputt: list[str] = []
        ungelistet: list[str] = []
        ungeprueft: list[str] = []
        erreichbar: list[str] = []
        for name, r in zip(gepruefte, ergebnisse, strict=True):
            if isinstance(r, BaseException):
                kaputt.append(f"{name}: {type(r).__name__}: {r}"[:160])
            elif r.get("ok") is None:
                ungeprueft.append(name)
            elif not r.get("ok"):
                kaputt.append(f"{name}: {r.get('detail')}"[:160])
            elif r.get("listed") is False:
                ungelistet.append(f"{name}: {r.get('detail')}"[:160])
            else:
                erreichbar.append(name)

        mehr = len(namen) - MAX_MODELL_PROBEN if gekappt else 0
        zusatz = f" ({mehr} more unchecked)" if gekappt else ""
        if ungeprueft:
            zusatz += f"; not checkable without a language call: {', '.join(ungeprueft)}"
        daten = {
            "checked": gepruefte,
            "truncated": gekappt,
            "unchecked": ungeprueft,
            "more": mehr,
            "unchecked_names": ", ".join(ungeprueft),
        }
        # The sentence has an optional tail (cut off / not checkable). Each combination is a
        # message key of its own — a tail pieced together in code could not be translated.
        if kaputt or ungelistet:
            probleme = "; ".join(kaputt + ungelistet)
            daten["problems"] = probleme
            status: Status = "fail" if kaputt else "warn"
            if status == "fail":
                if gekappt and ungeprueft:
                    return _check(
                        "llm",
                        status,
                        probleme + zusatz,
                        key="llmFailedMoreUnchecked",
                        **daten,
                    )
                if gekappt:
                    return _check("llm", status, probleme + zusatz, key="llmFailedMore", **daten)
                if ungeprueft:
                    return _check(
                        "llm", status, probleme + zusatz, key="llmFailedUnchecked", **daten
                    )
                return _check("llm", status, probleme + zusatz, key="llmFailed", **daten)
            if gekappt and ungeprueft:
                return _check("llm", status, probleme + zusatz, key="llmWarnMoreUnchecked", **daten)
            if gekappt:
                return _check("llm", status, probleme + zusatz, key="llmWarnMore", **daten)
            if ungeprueft:
                return _check("llm", status, probleme + zusatz, key="llmWarnUnchecked", **daten)
            return _check("llm", status, probleme + zusatz, key="llmWarn", **daten)
        if not erreichbar:
            return _check(
                "llm",
                "skipped",
                f"Not checkable without a language call: {', '.join(ungeprueft)} - test them "
                'individually with "Test" under AI models',
                key="llmNotCheckable",
                **daten,
            )
        daten["names"] = ", ".join(erreichbar)
        detail = f"{', '.join(erreichbar)} reachable{zusatz}"
        if gekappt and ungeprueft:
            return _check("llm", "ok", detail, key="llmOkMoreUnchecked", **daten)
        if gekappt:
            return _check("llm", "ok", detail, key="llmOkMore", **daten)
        if ungeprueft:
            return _check("llm", "ok", detail, key="llmOkUnchecked", **daten)
        return _check("llm", "ok", detail, key="llmOk", **daten)
    except Exception as exc:
        return _check(
            "llm",
            "fail",
            f"{type(exc).__name__}: {exc}"[:200],
            key="llmError",
            error=f"{type(exc).__name__}: {exc}"[:200],
        )


# --- Keys (K6) -------------------------------------------------------------------------


async def pruefe_schluessel() -> Check:
    """Are the keys as an operator expects them? (K6)

    Two states that one otherwise sees nowhere: whether a rotation of the `ENCRYPTION_KEY` is
    currently running (two keys in use — the intermediate state should be ended) and whether the
    bootstrap key from the environment still applies although there has long been a managed
    **admin** key.

    Only keys with `admin` are counted: only one of them is a way back. Until 2026-11
    every active key counted — an instance with nothing but Morfira's `api`/`act_as` key
    got "still applies" reported, and whoever followed the warning locked themselves out (ADR-065).

    This is **not** an assessment of the keys themselves — only the information on what state the
    installation is in. Whoever wants to switch off should see beforehand whether they have a way
    back.
    """
    try:
        from sqlalchemy import select

        from app.api.auth import SCOPE_ADMIN
        from app.core.config import get_config
        from app.core.crypto import get_crypto
        from app.db.database import get_session_factory
        from app.db.models import ApiKey

        cfg = get_config()
        async with get_session_factory()() as session:
            scopes = (
                (
                    await session.execute(
                        select(ApiKey.scopes).where(ApiKey.active, ApiKey.deleted_at.is_(None))
                    )
                )
                .scalars()
                .all()
            )
        db_admin = sum(1 for s in scopes if SCOPE_ADMIN in (s or []))

        rotating = get_crypto().rotating
        daten = {
            "encryption_key_rotating": rotating,
            "bootstrap_keys_enabled": cfg.bootstrap_keys_enabled,
            "db_api_keys": len(scopes),
            "db_admin_keys": db_admin,
        }
        if rotating:
            return _check(
                "keys",
                "warn",
                "Key rotation in progress (old key still set) - remove "
                "ENCRYPTION_KEY_PREVIOUS after the rewrite",
                key="keysRotating",
                **daten,
            )
        if cfg.bootstrap_keys_enabled and db_admin:
            return _check(
                "keys",
                "warn",
                f"The bootstrap key from the environment still applies although {db_admin} "
                "managed admin keys exist",
                key="keysBootstrapStillActive",
                **daten,
            )
        if cfg.bootstrap_keys_enabled:
            return _check(
                "keys",
                "ok",
                "The bootstrap key is the only admin access - create and test a managed "
                "admin key before switching it off",
                key="keysBootstrapOnly",
                **daten,
            )
        return _check("keys", "ok", "Key setup looks fine", key="keysInOrder", **daten)
    except Exception as exc:
        return _check(
            "keys",
            "fail",
            f"{type(exc).__name__}: {exc}"[:200],
            key="keysError",
            error=f"{type(exc).__name__}: {exc}"[:200],
        )


# --- Mail sending without login (F3, ADR-073) -------------------------------------------

#: The name of the agent tool that sends mail via Core's `smtp_*` settings.
EMAIL_WERKZEUG = "email_send"


async def pruefe_smtp() -> Check:
    """Does Core send mail **without login**?

    The tool `email_send` and the channels with plugin `smtp` call `aiosmtplib.send(hostname,
    port)` — without user, without password, without a STARTTLS requirement. A mail server that
    requires
    login (M365, Gmail, almost every provider) accepts nothing this way; after approval the agent
    gets
    an error, a channel falls silent into the log. This is not being rebuilt (E6 a: Morfira
    delivers, Core
    SMTP is deprecated) — but whoever has it switched on should read about it here.

    `warn` only if a way is actually active: the tool as an active plugin **and** an
    `smtp_host`, or an active `smtp` channel. Otherwise `ok` — no sending via Core.
    """
    try:
        from sqlalchemy import select

        from app.db.database import get_session_factory
        from app.db.models import NotificationChannel, Plugin
        from app.db.settings_service import get_settings_service

        async with get_session_factory()() as session:
            werkzeug_aktiv = bool(
                (
                    await session.execute(
                        select(Plugin.active).where(Plugin.name == EMAIL_WERKZEUG)
                    )
                ).scalar_one_or_none()
            )
            kanaele = list(
                (
                    await session.execute(
                        select(NotificationChannel.name).where(
                            NotificationChannel.active, NotificationChannel.plugin == "smtp"
                        )
                    )
                )
                .scalars()
                .all()
            )
        host = get_settings_service().get_str("smtp_host", "")
        kanal_namen = ", ".join(kanaele[:3])
        daten = {
            "tool_active": werkzeug_aktiv,
            "smtp_host": bool(host),
            "smtp_channels": kanaele,
            "tool": EMAIL_WERKZEUG,
            "host": host,
            "channel_count": len(kanaele),
            "channels": kanal_namen,
        }
        if not (werkzeug_aktiv and host) and not kanaele:
            return _check(
                "smtp",
                "ok",
                "No mail sending via Core configured",
                key="smtpNone",
                **daten,
            )
        tail = (
            " - without login at the mail server; M365, Gmail and most providers accept "
            "nothing this way. Morfira delivers mail (notifications)."
        )
        tool_teil = f"Mail tool ({EMAIL_WERKZEUG}) sends to {host}"
        kanal_teil = f"{len(kanaele)} channel(s) via smtp ({kanal_namen})"
        if werkzeug_aktiv and host and kanaele:
            return _check(
                "smtp",
                "warn",
                f"{tool_teil} · {kanal_teil}{tail}",
                key="smtpToolAndChannelsActive",
                **daten,
            )
        if kanaele:
            return _check("smtp", "warn", kanal_teil + tail, key="smtpChannelsActive", **daten)
        return _check("smtp", "warn", tool_teil + tail, key="smtpToolActive", **daten)
    except Exception as exc:
        return _check(
            "smtp",
            "fail",
            f"{type(exc).__name__}: {exc}"[:200],
            key="smtpError",
            error=f"{type(exc).__name__}: {exc}"[:200],
        )


# --- Zusammenfassung ------------------------------------------------------------------

_RANG: dict[Status, int] = {"ok": 0, "skipped": 0, "warn": 1, "fail": 2}


async def ops_status(*, probe_netz: bool = True) -> dict[str, Any]:
    """All checks; `probe_netz=False` leaves out the network calls (embedder/model).

    With network probes (the "Betrieb" (operations) page of the administration) probing is
    **fresh**, and the result
    goes into the cache that Morfira reads from (ADR-072)."""
    checks: list[Check] = [
        pruefe_platte(),
        pruefe_ablage(),
        pruefe_schleifen(),
        await pruefe_migrationen(),
        await pruefe_schluessel(),
        await pruefe_smtp(),
    ]
    if probe_netz:
        checks.extend(await netzproben_jetzt())
    return {
        "status": _gesamt(c.status for c in checks),
        "checked_at": datetime.now(UTC).isoformat(),
        "checks": [asdict(c) for c in checks],
    }


def _gesamt(stati: Any) -> Status:
    schlechtester = max((_RANG[s] for s in stati), default=0)
    return "ok" if schlechtester == 0 else ("warn" if schlechtester == 1 else "fail")


# --- Network probes in the cache (ADR-072) ---------------------------------------------


@dataclass
class _Netzstand:
    checks: list[Check]
    checked_at: datetime


_netzstand: _Netzstand | None = None
_netzlauf: asyncio.Task[None] | None = None
_letzter_beginn: datetime | None = None


def netzproben_zuruecksetzen() -> None:
    """For tests: empty the cache and the clock."""
    global _netzstand, _netzlauf, _letzter_beginn
    _netzstand = None
    _netzlauf = None
    _letzter_beginn = None


async def _mit_frist(name: str, probe: Any) -> Check:
    try:
        return cast(Check, await asyncio.wait_for(probe, NETZPROBE_FRIST_S))
    except TimeoutError:
        return _check(
            name,
            "fail",
            f"No response after {int(NETZPROBE_FRIST_S)} s",
            key="probeTimeout",
            seconds=int(NETZPROBE_FRIST_S),
        )


async def _proben() -> list[Check]:
    global _netzstand
    checks = list(
        await asyncio.gather(
            _mit_frist("embedder", pruefe_embedder()), _mit_frist("llm", pruefe_modelle())
        )
    )
    _netzstand = _Netzstand(checks=checks, checked_at=datetime.now(UTC))
    return checks


async def netzproben_jetzt() -> list[Check]:
    """Probe embedders and models **now** (the administration) and cache the result;
    the interval for the next probe in the background counts from here."""
    global _letzter_beginn
    _letzter_beginn = datetime.now(UTC)
    return await _proben()


async def _netzlauf_im_hintergrund() -> None:
    try:
        await _proben()
    except Exception:
        # The checks catch for themselves; what arrives here is an error of the design. The last
        # state stays, the next fetch after the interval tries again.
        logger.warning("background network probe failed", exc_info=True)


def netzprobe_anstossen(now: datetime | None = None) -> bool:
    """A probe in the background — at most one at a time and at most every
    `NETZPROBE_ABSTAND_S` since the start of the last (also a fresh one from the administration).
    Returns whether one was triggered."""
    global _netzlauf, _letzter_beginn
    jetzt = now or datetime.now(UTC)
    if _netzlauf is not None and not _netzlauf.done():
        return False
    if (
        _letzter_beginn is not None
        and (jetzt - _letzter_beginn).total_seconds() < NETZPROBE_ABSTAND_S
    ):
        return False
    _letzter_beginn = jetzt
    _netzlauf = asyncio.create_task(_netzlauf_im_hintergrund())
    return True


def netzproben_aus_zwischenspeicher(now: datetime | None = None) -> list[dict[str, Any]]:
    """The last result of the network probes, without waiting — and, if it is due, a new
    probe in the background. If there was none yet, each probe shows `skipped` with `pending: true`:
    not checked never means "in order" (ADR-028)."""
    netzprobe_anstossen(now)
    if _netzstand is None:
        return [
            {
                **_kurz(
                    _check(
                        name,
                        "skipped",
                        "Probe running - the result will appear here on the next fetch",
                        key="probePending",
                    )
                ),
                "pending": True,
            }
            for name in NETZPROBEN
        ]
    geprueft = _netzstand.checked_at.isoformat()
    return [{**_kurz(c), "checked_at": geprueft} for c in _netzstand.checks]


async def ops_kurzfassung() -> dict[str, Any] | None:
    """The operating state for Morfira (ADR-064, ADR-072): overall status and one sentence per
    check.

    Morfira shows it in its operations check — without an admin key, via the status that Apps
    queries anyway with its own key; each check as its own item. **With network probes, but
    from the cache** (ADR-072): the status never waits for embedders or models; every
    network probe carries `checked_at` (when it was probed) or `pending` (none yet). Each check
    carries its message `key` and the raw values (`data`) so that the apps formulate the
    sentence in the person's language; `detail` is the English fallback. If the status itself
    fails, it is `None` — Morfira then shows "not checkable" instead of the whole status toppling.
    """
    try:
        stand = await ops_status(probe_netz=False)
        netz = netzproben_aus_zwischenspeicher()
    except Exception:
        logger.warning("ops summary for Morfira failed", exc_info=True)
        return None
    checks = [{k: v for k, v in c.items() if v is not None} for c in stand["checks"]] + netz
    return {
        "status": _gesamt(c["status"] for c in checks),
        "checked_at": stand["checked_at"],
        "checks": checks,
    }
