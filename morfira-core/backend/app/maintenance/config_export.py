"""K7 phase 1: an instance's configuration as a package.

**What** is exported is a decision (`EXPORT_OBJEKTE`) — which table carries configuration
and which runtime data, no heuristic can answer: `agent_runs` hangs on the same
table as `agent_prompts` and still does not belong in the package.

**How** it is serialized, by contrast, derives from the data model (spike V2): foreign keys
are in SQLAlchemy, so they need not be maintained by hand. Whoever adds a column
gets it in the export — whoever adds a reference gets it translated. This very drift was
the problem in Morfira: `httpConnectorId` and `uploadActionId` traveled for years
untranslated, because nobody entered them in the hand-maintained table (ADR 0156/0158).

**Known limit: instance-specific paths.** A value like `notes_mirror_dir` or
`plugins.module_path` points to a directory of **this** installation. It travels along and is wrong
on
the target instance — that cannot be fixed automatically, because only the operator knows where
the counterpart is. The import has to name such values (phase 2); an export that
silently leaves them out would lose configuration that is right elsewhere.

**Secrets never travel** (decision E1). Every `*_encrypted` column is left out; the
package instead carries a **list of values to be supplied**. The same goes for two places
where a secret is in **plain text** (ADR-039): a password in a connection URL
(`postgresql://nutzer:pw@host` in the `database_url` of `sql_query`, whatever the column
or JSON depth — it is removed, the user stays) and the value of a setting with
`is_secret`. After the import the
setup stands — it is *ready*, not *finished*, and the operator knows what is missing instead of
searching for it.
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import models
from app.db.database import get_session_factory
from app.db.models import Base

#: Format marker and version, following the pattern of Apps ADR 0043. A package says itself what it
#: is — an import that meets a foreign file should notice that before it unpacks it.
FORMAT = "morfiraCoreConfig"
FORMAT_VERSION = 1

#: Columns that never travel. `id` and timestamps belong to the instance; `*_encrypted` is the
#: secret part (E1), and runtime state has no business on a target instance.
NIE = {
    "id",
    "created_at",
    "updated_at",
    "deleted_at",
    "last_heartbeat_at",
    "heartbeat_since",
    "last_sync",
    "last_error",
    "last_used_at",
    "security_findings",
}


@dataclass(frozen=True)
class ExportObjekt:
    """A configuration object and its mapping tables."""

    modell: type[Base]
    #: The natural key — it replaces the UUID in the package.
    schluessel: str
    #: Mapping tables that belong to this object (prompts, tools, …).
    kinder: tuple[type[Base], ...] = ()
    #: Is the key suitable for **matching** on import?
    #:
    #: Three objects carry no unique one: a budget is global and has none at all
    #: (`scope_ref` is NULL there), several event rules for the same event are normal, and
    #: `processing_rules.name` is enforced nowhere. They travel along anyway — for a
    #: support bundle "which limits apply here?" is one of the most useful pieces of information.
    #:
    #: But the preview must **say** so: without matching, an import cannot
    #: recognize them again and creates them anew on every run. Doing that silently would be the
    #: worst solution; keeping it quiet and leaving them out the second worst.
    abgleichbar: bool = True


#: What configuration is — a deliberate list, not a heuristic.
#:
#: The order is the **topological** one from spike V2: targets before their references. It is
#: written
#: out here because an import has to follow it and a reader should see it; a
#: guard checks it against the foreign keys so that it does not drift.
EXPORT_OBJEKTE: tuple[ExportObjekt, ...] = (
    ExportObjekt(models.Setting, "key"),
    ExportObjekt(models.Plugin, "name"),
    ExportObjekt(models.LlmModel, "name"),
    ExportObjekt(models.Collection, "name"),
    ExportObjekt(models.DataSource, "name"),
    ExportObjekt(models.ProcessingRule, "name", abgleichbar=False),
    ExportObjekt(models.McpServer, "name"),
    ExportObjekt(models.Skill, "name", (models.SkillItem,)),
    ExportObjekt(models.PromptTemplate, "name"),
    ExportObjekt(
        models.Agent,
        "name",
        (models.AgentPrompt, models.AgentTool, models.AgentSkill, models.AgentCollection),
    ),
    ExportObjekt(
        models.Setup,
        "slug",
        (
            models.SetupPrompt,
            models.SetupCollection,
            models.SetupTool,
            models.SetupSkill,
            models.SetupMcpServer,
        ),
    ),
    ExportObjekt(models.NotificationChannel, "name"),
    ExportObjekt(models.EventRule, "event", abgleichbar=False),
    ExportObjekt(models.Contact, "name"),
    ExportObjekt(models.Budget, "scope_ref", abgleichbar=False),
)


def _kennung(row: Any) -> Any:
    """The UUID of a row.

    Via `getattr`, because `Base` does not declare the field — every model carries it, the
    base class knows nothing about it. A declaration on `Base` would be the alternative and an
    untruth: not every future table has to have a UUID as its key.
    """
    return row.id


def _verweise(modell: type[Base]) -> dict[str, str]:
    """Column → target table, from the foreign keys (spike V2)."""
    return {
        spalte.name: next(iter(spalte.foreign_keys)).column.table.name
        for spalte in modell.__table__.columns
        if spalte.foreign_keys
    }


def _klasse_fuer(tabelle: str) -> type[Base] | None:
    return next(
        (k for k in models.Base.__subclasses__() if getattr(k, "__tablename__", None) == tabelle),
        None,
    )


def _natuerlicher_schluessel(modell: type[Base]) -> str | None:
    for kandidat in ("name", "slug", "key", "event"):
        if kandidat in {c.name for c in modell.__table__.columns}:
            return kandidat
    return None


#: `schema://nutzer:passwort@` — the password of a connection URL. An `@` or `/` in the password
#: would have to be percent-encoded in a URL anyway, so it ends at the first of them.
_URL_PASSWORT = re.compile(r"(?P<vorn>[A-Za-z][A-Za-z0-9+.\-]*://[^:/@\s]*):[^@/\s]+@")


def _ohne_passwoerter(wert: Any, pfad: str, funde: list[str]) -> Any:
    """Removes passwords from connection URLs, at any depth (ADR-039).

    **Removed, not masked:** a placeholder in the value would look like a password and be used
    as one on the target instance (the same consideration as E1). The finding goes into
    `secrets_to_supply`; the URL without a password fails loudly at the login there, instead of
    silently
    working with a wrong value."""
    if isinstance(wert, str):
        neu = _URL_PASSWORT.sub(r"\g<vorn>@", wert)
        if neu != wert:
            funde.append(pfad)
        return neu
    if isinstance(wert, dict):
        return {
            k: _ohne_passwoerter(v, f"{pfad}.{k}" if pfad else str(k), funde)
            for k, v in wert.items()
        }
    if isinstance(wert, list):
        return [_ohne_passwoerter(v, f"{pfad}[{i}]", funde) for i, v in enumerate(wert)]
    return wert


def _geheimnis_spalten(modell: type[Base]) -> list[str]:
    return [c.name for c in modell.__table__.columns if c.name.endswith("_encrypted")]


async def _namen_map(session: AsyncSession, tabelle: str) -> dict[Any, str]:
    """UUID → natural name for a target table."""
    klasse = _klasse_fuer(tabelle)
    if klasse is None:
        return {}
    schluessel = _natuerlicher_schluessel(klasse)
    if schluessel is None:
        return {}
    zeilen = (await session.execute(select(klasse))).scalars().all()
    return {_kennung(row): getattr(row, schluessel) for row in zeilen}


async def _zeile(
    session: AsyncSession, row: Any, modell: type[Base], ohne: set[str] | None = None
) -> dict[str, Any]:
    """A row as a package entry: without identifiers, without secrets, references as names."""
    verweise = _verweise(modell)
    aus: dict[str, Any] = {}
    for spalte in modell.__table__.columns:
        name = spalte.name
        if name in NIE or name in (ohne or set()) or name.endswith("_encrypted"):
            continue
        wert = getattr(row, name)
        if name in verweise:
            # A reference travels as the name of the other side — never as a UUID.
            if wert is None:
                aus[name[:-3] if name.endswith("_id") else name] = None
            else:
                namen = await _namen_map(session, verweise[name])
                aus[name[:-3] if name.endswith("_id") else name] = namen.get(wert)
            continue
        aus[name] = wert
    return aus


async def _kinder(
    session: AsyncSession, kind_modell: type[Base], eltern_spalte: str, eltern_id: Any
) -> list[dict[str, Any]]:
    zeilen = (
        (
            await session.execute(
                select(kind_modell).where(getattr(kind_modell, eltern_spalte) == eltern_id)
            )
        )
        .scalars()
        .all()
    )
    # The parent relationship is in the nesting — naming it again would be noise.
    return [await _zeile(session, row, kind_modell, ohne={eltern_spalte}) for row in zeilen]


def checksumme(inhalt: dict[str, Any]) -> str:
    """SHA-256 over the canonical, key-sorted form (pattern: Apps ADR 0043).

    It proves **integrity, not origin**: whoever changes the package can recompute the sum.
    It catches the damaged transport, not ill will — and that is
    exactly what it is there for.
    """
    kanonisch = json.dumps(inhalt, sort_keys=True, ensure_ascii=False, default=str)
    return hashlib.sha256(kanonisch.encode("utf-8")).hexdigest()


async def exportiere() -> dict[str, Any]:
    """The whole configuration as a package (decision E2: instance, not selection)."""
    from app.core.config import get_config

    objekte: dict[str, list[dict[str, Any]]] = {}
    nachzutragen: list[dict[str, str]] = []

    async with get_session_factory()() as session:
        for eintrag in EXPORT_OBJEKTE:
            tabelle = eintrag.modell.__tablename__
            zeilen = (await session.execute(select(eintrag.modell))).scalars().all()
            geheim = _geheimnis_spalten(eintrag.modell)

            gesammelt: list[dict[str, Any]] = []
            for row in zeilen:
                daten = await _zeile(session, row, eintrag.modell)
                for kind in eintrag.kinder:
                    eltern_spalte = next(
                        s for s, ziel in _verweise(kind).items() if ziel == tabelle
                    )
                    daten[kind.__tablename__] = await _kinder(
                        session, kind, eltern_spalte, _kennung(row)
                    )

                schluessel = str(getattr(row, eintrag.schluessel, ""))
                # A setting marked as secret travels without a value (ADR-039) — otherwise
                # `is_secret` (ADR-032) would be ineffective precisely at export.
                if getattr(row, "is_secret", False) and "value" in daten:
                    del daten["value"]
                    nachzutragen.append({"object": tabelle, "key": schluessel, "field": "value"})
                funde: list[str] = []
                daten = _ohne_passwoerter(daten, "", funde)
                for fundstelle in funde:
                    nachzutragen.append({"object": tabelle, "key": schluessel, "field": fundstelle})
                gesammelt.append(daten)

                # E1: what is missing is in the package as a list — not as a placeholder in the
                # value, where
                # someone might take it for a real key.
                for spalte in geheim:
                    if getattr(row, spalte) is not None:
                        nachzutragen.append(
                            {
                                "object": tabelle,
                                "key": str(getattr(row, eintrag.schluessel, "")),
                                "field": spalte,
                            }
                        )
            objekte[tabelle] = gesammelt

    inhalt: dict[str, Any] = {"objects": objekte, "secrets_to_supply": nachzutragen}
    return {
        FORMAT: FORMAT_VERSION,
        "exported_at": datetime.now(UTC).isoformat(),
        "source_version": get_config().suite_version,
        "checksum": checksumme(inhalt),
        **inhalt,
    }


def pruefe_paket(paket: dict[str, Any]) -> list[str]:
    """What is wrong with a package — for the import (phase 2) and as a self-check.

    Separate from unpacking: a package that only shows its flaws on importing has already
    touched half the instance.
    """
    fehler: list[str] = []
    if paket.get(FORMAT) != FORMAT_VERSION:
        fehler.append(
            f"Not a package of this kind or wrong version (expected {FORMAT}: {FORMAT_VERSION})"
        )
        return fehler  # Everything further would be guessing about a foreign format.

    inhalt = {k: paket.get(k) for k in ("objects", "secrets_to_supply")}
    if paket.get("checksum") != checksumme(inhalt):
        fehler.append("Checksum does not match — the package was changed in transit")

    objekte = paket.get("objects")
    if not isinstance(objekte, dict):
        fehler.append("The package contains no objects")
        return fehler

    bekannt = {e.modell.__tablename__ for e in EXPORT_OBJEKTE}
    for name in objekte:
        if name not in bekannt:
            fehler.append(f"Unknown object type in the package: {name}")
    return fehler
