"""K7 phase 2a: what would happen if this package were imported?

**Show first, then do** — the pattern of `notes/import`, and here it weighs more: a
configuration import touches setups, agents and models on which the running operation depends.

The preview is **purely read-only**. It answers three questions that an operator has before
importing:

1. *Is the package in order?* — format, version, checksum (`config_export.pruefe_paket`).
2. *What would be added, what would stay?* — per object type the new and the existing names. What
exists
   is **skipped, not overwritten** (decision E3): an import cannot break anything.
3. *What would fail here?* — and **completely**, not just the first case.

**A fresh instance is not empty.** It brings factory configuration — seeded
agents, settings, plugins. An import therefore never meets emptiness, and from that follows a
limit one has to know: whoever transfers a **customized** version of a seeded object
does not get it; what exists wins (E3). The preview makes it visible by naming the
name under `skipped` instead of silently passing over it.

The third point is the lesson from spike V4: a plugin entry also comes about without a loadable
module
(ADR-001), but a collection requires a **loaded** embedder (ADR-023). A package whose
embedder plugin is missing on the target instance therefore creates the plugin and then fails at the
collection. Whoever aborted at the first error would leave half and no statement about what
else would have been missing.
"""

from __future__ import annotations

import logging
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.database import get_session_factory
from app.db.models import Base
from app.maintenance.config_export import EXPORT_OBJEKTE, _kennung, pruefe_paket

logger = logging.getLogger(__name__)


#: A value is instance-specific if it looks like a **file system path** — it then points
#: to a directory of *this* installation and is wrong elsewhere.
#:
#: The first version instead reported two *field names* (`module_path`, `entrypoint`) across the
#: board
#: and thereby produced **69 notices** on the real instance — among them
#: "entrypoint zeigt auf 'CodeInterpreterTool'". That is a class name, not a path. A
#: notice system whose messages are nine tenths noise gets skimmed over, and then
#: it is missing at the one entry that matters.
def _ist_pfad(wert: Any) -> bool:
    if not isinstance(wert, str) or not wert:
        return False
    # Absolute or home-relative — a module name like `code_interpreter` is neither.
    return wert.startswith("/") or wert.startswith("~") or wert.startswith("./")


#: Fields that describe the **shipped state**, not this installation. A default is the same on
#: every instance and can therefore be instance-specifically wrong nowhere.
AUSLIEFERUNGSFELDER = frozenset({"default_value"})


def _ist_instanzspezifisch(feld: str, wert: Any, zeile: dict[str, Any]) -> bool:
    """Did the operator set this path **themselves**?

    The second refinement of the same lesson. After the field-name version produced 69 notices
    and the path version 5, there were still two left that appear on **every** instance:
    the default `./data/vault` — once as `default_value`, once as an unchanged `value`.

    A notice that a freshly installed installation also shows carries no information. It
    costs the same attention as a real one, though, and that is exactly how one gets out of the
    habit
    of looking.
    """
    if not _ist_pfad(wert):
        return False
    if feld in AUSLIEFERUNGSFELDER:
        return False
    # Unchanged from the shipped state ⇒ just as right on the target instance as here.
    return wert != zeile.get("default_value")


def ausfuehrbar(tabelle: str, zeile: dict[str, Any]) -> str | None:
    """What this entry would **execute** — `None` if nothing (ADR-039).

    A stdio MCP server starts its `command` with `args` as a process, a plugin loads its
    `module_path` as Python code. A package that brings such a thing brings code along: a
    system-house package with a stdio server `sh -c …` was, until now, executed on the next tool
    call,
    without the preview ever having shown the command (`_ist_pfad` only recognizes paths).
    Therefore such an entry arrives **inactive**, and the preview names what it would execute —
    switching it on is afterwards a deliberate action, and for the plugin ADR-023 checks it.
    """
    if tabelle == "plugins":
        modul = zeile.get("module_path") or "?"
        einstieg = zeile.get("entrypoint") or "?"
        return f"loads Python code: module '{modul}', entry point '{einstieg}'"
    if tabelle == "mcp_servers" and (zeile.get("transport") == "stdio" or zeile.get("command")):
        argumente = " ".join(str(a) for a in (zeile.get("args") or []))
        befehl = f"{zeile.get('command') or ''} {argumente}".strip()
        return f"starts a process: '{befehl}'"
    return None


async def _vorhandene_namen(modell: type[Base], schluessel: str) -> set[str]:
    async with get_session_factory()() as session:
        zeilen: list[Any] = list((await session.execute(select(modell))).scalars().all())
    return {str(getattr(row, schluessel)) for row in zeilen if getattr(row, schluessel, None)}


def _ist_geladen(name: str) -> bool:
    """Has **this** instance loaded the plugin? (ADR-023 "Active means loaded")

    Not: is it in the table. An entry also comes about without a module (ADR-001) — precisely
    why the table is not enough as an answer, and precisely why otherwise the
    collection pointing to it fails (spike V4).
    """
    try:
        from app.pluginkernel.registry import get_plugin_registry

        return get_plugin_registry().is_loaded(name)
    except Exception:  # pragma: no cover - registry not initialized yet
        logger.warning("plugin registry not available for preview", exc_info=True)
        return False


async def vorschau(paket: dict[str, Any]) -> dict[str, Any]:
    """What an import would do — without doing anything."""
    fehler = pruefe_paket(paket)
    if fehler:
        # Dissecting an unusable package further would be guessing about a foreign file.
        return {"valid": False, "errors": fehler, "blockers": [], "notes": [], "plan": {}}

    objekte: dict[str, list[dict[str, Any]]] = paket.get("objects", {})
    plan: dict[str, dict[str, Any]] = {}
    blocker: list[str] = []
    hinweise: list[str] = []

    for eintrag in EXPORT_OBJEKTE:
        tabelle = eintrag.modell.__tablename__
        zeilen = objekte.get(tabelle, [])
        if not zeilen:
            continue

        if not eintrag.abgleichbar:
            # Without a unique key one cannot say whether an entry is already there.
            # Naming that openly is the only honest answer — a silent match on an
            # ambiguous field would skip foreign entries or create one's own twice.
            plan[tabelle] = {"new": [], "skipped": [], "count": len(zeilen), "matchable": False}
            hinweise.append(
                f"{tabelle}: {len(zeilen)} entry/entries without a unique key — "
                "an import cannot recognize them and creates them again"
            )
            continue

        vorhanden = await _vorhandene_namen(eintrag.modell, eintrag.schluessel)
        namen = [str(z.get(eintrag.schluessel, "")) for z in zeilen]
        plan[tabelle] = {
            "new": sorted(n for n in namen if n and n not in vorhanden),
            "skipped": sorted(n for n in namen if n and n in vorhanden),
            "matchable": True,
        }

        for zeile in zeilen:
            name = str(zeile.get(eintrag.schluessel, ""))

            # Blocker: a collection needs an embedder that THIS instance has loaded.
            if tabelle == "collections":
                embedder = zeile.get("embedder_plugin")
                if embedder and name not in vorhanden and not _ist_geladen(str(embedder)):
                    blocker.append(
                        f"Knowledge base '{name}' needs the embedder '{embedder}' — "
                        "it is not loaded on this instance"
                    )

            # Notice: what a new entry would execute — explicitly, and that it arrives inactive
            # (ADR-039). A skipped entry executes nothing new.
            wirkung = ausfuehrbar(tabelle, zeile)
            if wirkung is not None and name not in vorhanden:
                hinweise.append(
                    f"{tabelle} '{name}' {wirkung} — created inactive, "
                    "switch it on only after review"
                )

            # Notices: paths of this installation that are wrong elsewhere.
            for feld, wert in zeile.items():
                if _ist_instanzspezifisch(feld, wert, zeile):
                    hinweise.append(f"{tabelle} '{name}': {feld} points to '{wert}'")

    return {
        "valid": True,
        "errors": [],
        "blockers": sorted(set(blocker)),
        "notes": sorted(set(hinweise)),
        "plan": plan,
        "secrets_to_supply": paket.get("secrets_to_supply", []),
    }


# --------------------------------------------------------------------------------------
# Phase 2b: the import
# --------------------------------------------------------------------------------------


def _kind_tabellen(eintrag: Any) -> dict[str, tuple[type[Base], str]]:
    """Child table → (model, column that points to the parent object)."""
    from app.maintenance.config_export import _verweise

    raus: dict[str, tuple[type[Base], str]] = {}
    eltern = eintrag.modell.__tablename__
    for kind in eintrag.kinder:
        spalte = next(s for s, ziel in _verweise(kind).items() if ziel == eltern)
        raus[kind.__tablename__] = (kind, spalte)
    return raus


async def _name_zu_id(session: AsyncSession, tabelle: str, name: str) -> Any | None:
    """The reverse of the export: the name becomes an identifier again — **this** instance's."""
    from app.maintenance.config_export import _klasse_fuer, _natuerlicher_schluessel

    klasse = _klasse_fuer(tabelle)
    if klasse is None:
        return None
    schluessel = _natuerlicher_schluessel(klasse)
    if schluessel is None:
        return None
    zeile = (
        await session.execute(select(klasse).where(getattr(klasse, schluessel) == name))
    ).scalar_one_or_none()
    return _kennung(zeile) if zeile is not None else None


async def _spalten_werte(
    session: AsyncSession, modell: type[Base], daten: dict[str, Any], kinder: set[str]
) -> tuple[dict[str, Any], list[str]]:
    """Package entry → column values. Names become identifiers, unresolvable things are reported."""
    from app.maintenance.config_export import _verweise

    verweise = _verweise(modell)
    spalten = {c.name for c in modell.__table__.columns}
    werte: dict[str, Any] = {}
    fehlend: list[str] = []

    for feld, wert in daten.items():
        if feld in kinder:
            continue
        # A reference traveled as a name; in the package it is called without `_id`.
        spalte = f"{feld}_id" if f"{feld}_id" in verweise else feld
        if spalte in verweise:
            if wert is None:
                werte[spalte] = None
                continue
            kennung = await _name_zu_id(session, verweise[spalte], str(wert))
            if kennung is None:
                fehlend.append(f"{feld} = '{wert}'")
                continue
            werte[spalte] = kennung
        elif feld in spalten:
            werte[feld] = wert
    return werte, fehlend


async def importiere(
    paket: dict[str, Any], *, nur: list[str] | None = None, mit_unabgleichbaren: bool = False
) -> dict[str, Any]:
    """Import the package (K7 phase 2b).

    Three properties that follow from the spikes and decisions:

    * **What exists wins** (E3). An import cannot break anything; what is already there is
      skipped and named.
    * **Carry on and collect** (spike V4). Aborting at the first error would leave
      half the instance and no statement about what else would have been missing. The transaction
      covers
      **one object with its children** — a setup without its prompts would be worse than a
      missing setup.
    * **Objects that cannot be matched stay out** unless they are explicitly
      requested: without a unique key every run would create them again, and an import that
      must not be run twice is a trap.

    `nur` selects object types (E2: the choice is made at **import**, not at export).
    """
    fehler = pruefe_paket(paket)
    if fehler:
        return {"ok": False, "errors": fehler, "created": {}, "skipped": {}, "failed": []}

    objekte: dict[str, list[dict[str, Any]]] = paket.get("objects", {})
    angelegt: dict[str, list[str]] = {}
    uebersprungen: dict[str, list[str]] = {}
    gescheitert: list[dict[str, str]] = []
    inaktiv: dict[str, list[str]] = {}

    for eintrag in EXPORT_OBJEKTE:
        tabelle = eintrag.modell.__tablename__
        if nur is not None and tabelle not in nur:
            continue
        zeilen = objekte.get(tabelle, [])
        if not zeilen:
            continue
        if not eintrag.abgleichbar and not mit_unabgleichbaren:
            uebersprungen.setdefault(tabelle, []).append(
                f"({len(zeilen)} without a unique key — not imported)"
            )
            continue

        vorhanden = (
            await _vorhandene_namen(eintrag.modell, eintrag.schluessel)
            if eintrag.abgleichbar
            else set()
        )
        kind_map = _kind_tabellen(eintrag)

        for daten in zeilen:
            name = str(daten.get(eintrag.schluessel, ""))
            if eintrag.abgleichbar and name in vorhanden:
                uebersprungen.setdefault(tabelle, []).append(name)
                continue

            # A collection needs an embedder that THIS instance has loaded (ADR-023).
            # The same check as in the preview — what it reports, the import rejects.
            if tabelle == "collections":
                embedder = daten.get("embedder_plugin")
                if embedder and not _ist_geladen(str(embedder)):
                    gescheitert.append(
                        {
                            "object": tabelle,
                            "key": name,
                            "reason": f"Embedder '{embedder}' is not loaded on this instance",
                        }
                    )
                    continue

            # A secret setting traveled without a value (ADR-039). It is newly created with its
            # default — never with a placeholder; an existing one was already skipped above,
            # so its real value stays untouched.
            if tabelle == "settings" and "value" not in daten:
                daten = {**daten, "value": daten.get("default_value") or ""}

            try:
                async with get_session_factory()() as session:
                    werte, fehlend = await _spalten_werte(
                        session, eintrag.modell, daten, set(kind_map)
                    )
                    if fehlend:
                        gescheitert.append(
                            {
                                "object": tabelle,
                                "key": name,
                                "reason": "Reference cannot be resolved: " + ", ".join(fehlend),
                            }
                        )
                        continue

                    # Executable things arrive inactive, whatever the package says (ADR-039).
                    deaktiviert = ausfuehrbar(tabelle, daten) is not None
                    if deaktiviert:
                        werte["active"] = False

                    zeile = eintrag.modell(**werte)
                    session.add(zeile)
                    await session.flush()

                    for kind_name, (kind_modell, eltern_spalte) in kind_map.items():
                        for kind_daten in daten.get(kind_name, []) or []:
                            kind_werte, kind_fehlend = await _spalten_werte(
                                session, kind_modell, kind_daten, set()
                            )
                            if kind_fehlend:
                                raise ValueError(
                                    f"{kind_name}: reference cannot be resolved: "
                                    + ", ".join(kind_fehlend)
                                )
                            kind_werte[eltern_spalte] = _kennung(zeile)
                            session.add(kind_modell(**kind_werte))

                    await session.commit()
                angelegt.setdefault(tabelle, []).append(name)
                if deaktiviert:
                    inaktiv.setdefault(tabelle, []).append(name)
            except Exception as exc:
                # Carry on: the operator should know **everything** that was missing in the end.
                logger.warning("import failed for %s '%s'", tabelle, name, exc_info=True)
                gescheitert.append(
                    {"object": tabelle, "key": name, "reason": f"{type(exc).__name__}: {exc}"[:300]}
                )

    return {
        "ok": not gescheitert,
        "errors": [],
        "created": {k: sorted(v) for k, v in angelegt.items()},
        "skipped": {k: sorted(v) for k, v in uebersprungen.items()},
        "failed": gescheitert,
        # What was created but deliberately not switched on — the operator must know.
        "inactive": {k: sorted(v) for k, v in inaktiv.items()},
        "secrets_to_supply": paket.get("secrets_to_supply", []),
    }
