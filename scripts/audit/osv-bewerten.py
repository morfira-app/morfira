#!/usr/bin/env python3
"""Assesses the findings of osv-scanner: runtime or development, known or new.

The weekly audit (`.github/workflows/audit.yml`) scans all lockfiles with osv-scanner. Its
result alone is no good as a signal: it knows around two hundred findings, most of them in tools
for build and test, and a run that is red every week is no longer read. This script
therefore separates two questions:

1. **Does the package run in the product?** From each lockfile the set of runtime packages is derived
   (pnpm: `dependencies` of the workspaces including their closure, npm: everything without `"dev": true`, uv: dependencies
   of the project including extras, without `dev-dependencies`). When in doubt, a package counts as runtime.
2. **Is the finding assessed?** `ausnahmen.toml` names per package the identifiers, a justification and an
   expiry date (one year at most). A new report on the same package is not covered by it and
   turns red. Tooling projects (`[werkzeug] lockfiles`) do not go into the product and count like
   development.

The run turns red (exit 1) only on a **runtime finding without a valid exception** or an
**expired** exception. Findings only in development and test are counted and listed, but do not make the
run red; unused exceptions are named (they should be deleted).

  Usage: osv-bewerten.py <osv.json> <ausnahmen.toml> <repo-root> [--heute YYYY-MM-DD]

"""

from __future__ import annotations

import datetime as dt
import json
import sys
import tomllib
from pathlib import Path

import yaml

# ── Runtime packages per lockfile ────────────────────────────────────────────────────────────────


def _pnpm_schluessel(schluessel: str) -> tuple[str, str]:
    """`@scope/name@1.2.3(peer@4)` → (`@scope/name`, `1.2.3`)."""
    start = 1 if schluessel.startswith("@") else 0
    at = schluessel.index("@", start)
    return schluessel[:at], schluessel[at + 1 :].split("(", 1)[0]


def pnpm_laufzeit(pfad: Path) -> set[tuple[str, str]]:
    lock = yaml.safe_load(pfad.read_text(encoding="utf-8"))
    importers = lock.get("importers", {})
    snapshots = lock.get("snapshots", {}) or {}
    offen: list[str] = []  # snapshot keys
    # Every workspace is part of the product (backend, frontend, the shared packages) — its
    # `dependencies` count, its `devDependencies` do not. `link:` points to another workspace,
    # which gets its turn here anyway.
    for eintrag in importers.values():
        for art in ("dependencies", "optionalDependencies"):
            for name, info in ((eintrag or {}).get(art) or {}).items():
                ref = info["version"] if isinstance(info, dict) else str(info)
                if not ref.startswith("link:"):
                    offen.append(f"{name}@{ref}")

    gesehen: set[str] = set()
    ergebnis: set[tuple[str, str]] = set()
    while offen:
        schluessel = offen.pop()
        if schluessel in gesehen:
            continue
        gesehen.add(schluessel)
        ergebnis.add(_pnpm_schluessel(schluessel))
        snap = snapshots.get(schluessel) or {}
        for art in ("dependencies", "optionalDependencies"):
            for name, ref in (snap.get(art) or {}).items():
                offen.append(f"{name}@{ref}")
    return ergebnis


def npm_laufzeit(pfad: Path) -> set[tuple[str, str]]:
    lock = json.loads(pfad.read_text(encoding="utf-8"))
    ergebnis = set()
    for ort, info in (lock.get("packages") or {}).items():
        if not ort or info.get("dev") is True or "version" not in info:
            continue
        name = info.get("name") or ort.rsplit("node_modules/", 1)[-1]
        ergebnis.add((name, info["version"]))
    return ergebnis


def uv_laufzeit(pfad: Path) -> set[tuple[str, str]]:
    lock = tomllib.loads(pfad.read_text(encoding="utf-8"))
    pakete = lock.get("package", [])
    nach_name: dict[str, list[dict]] = {}
    for p in pakete:
        nach_name.setdefault(p["name"], []).append(p)
    wurzeln = [p for p in pakete if "editable" in p.get("source", {}) or "virtual" in p.get("source", {})]

    ergebnis: set[tuple[str, str]] = set()
    offen: list[tuple[dict, frozenset[str]]] = []
    for w in wurzeln:  # the project itself: dependencies and ALL extras, without dev-dependencies
        offen.append((w, frozenset((w.get("optional-dependencies") or {}).keys())))
    gesehen: set[tuple[str, str, frozenset[str]]] = set()
    while offen:
        p, extras = offen.pop()
        merk = (p["name"], p.get("version", ""), extras)
        if merk in gesehen:
            continue
        gesehen.add(merk)
        if "version" in p and p not in wurzeln:
            ergebnis.add((p["name"], p["version"]))
        abh = list(p.get("dependencies") or [])
        for extra in extras:
            abh += (p.get("optional-dependencies") or {}).get(extra, [])
        for d in abh:
            kandidaten = nach_name.get(d["name"], [])
            if "version" in d:
                kandidaten = [k for k in kandidaten if k.get("version") == d["version"]] or kandidaten
            for k in kandidaten:  # ambiguous ⇒ all (when in doubt, runtime)
                offen.append((k, frozenset(d.get("extra") or [])))
    return ergebnis


def laufzeit(pfad: Path) -> set[tuple[str, str]]:
    if pfad.name == "pnpm-lock.yaml":
        return pnpm_laufzeit(pfad)
    if pfad.name == "package-lock.json":
        return npm_laufzeit(pfad)
    if pfad.name == "uv.lock":
        return uv_laufzeit(pfad)
    raise SystemExit(f"unbekanntes Lockfile: {pfad}")


def _norm(name: str) -> str:
    return name.lower().replace("_", "-").replace(".", "-")


# ── Assessment ───────────────────────────────────────────────────────────────────────────────────


def bewerten(
    osv: dict, ausnahmen: list[dict], wurzel: Path, heute: dt.date, werkzeug: frozenset[str] = frozenset()
) -> tuple[int, str]:
    zeilen: list[str] = []
    abgelaufen = [a for a in ausnahmen if a["bis"] < heute]
    genutzt: set[int] = set()
    neu: list[str] = []
    bekannt: list[str] = []
    entwicklung: list[str] = []

    for res in osv.get("results", []):
        rel = res["source"]["path"].removeprefix("/src/")
        # A tooling project (recordings, browser harness) does not go into the product: everything in it counts
        # like development.
        lauf = set() if rel in werkzeug else {(_norm(n), v) for n, v in laufzeit(wurzel / rel)}
        for pk in res.get("packages", []):
            name, version = pk["package"]["name"], pk["package"]["version"]
            ist_lauf = (_norm(name), version) in lauf
            for gruppe in pk.get("groups", []):
                ids = set(gruppe["ids"]) | set(gruppe.get("aliases", []))
                kennung = sorted(gruppe["ids"])[0]
                text = f"{rel}: {name} {version} — {kennung}"
                if not ist_lauf:
                    entwicklung.append(text)
                    continue
                treffer = [
                    i for i, a in enumerate(ausnahmen)
                    if ids & set(a["ids"]) and _norm(a["paket"]) == _norm(name) and a["bis"] >= heute
                ]
                if treffer:
                    genutzt.update(treffer)
                    bekannt.append(f"{text} (bis {ausnahmen[treffer[0]]['bis']})")
                else:
                    neu.append(text)

    ungenutzt = [a for i, a in enumerate(ausnahmen) if i not in genutzt and a["bis"] >= heute]

    zeilen.append(f"== Laufzeit: {len(neu)} neu, {len(bekannt)} bewertet ==")
    zeilen += [f"  ✗ {t}" for t in sorted(set(neu))]
    zeilen.append(f"== Abgelaufene Ausnahmen: {len(abgelaufen)} ==")
    zeilen += [f"  ✗ {a['paket']} ({', '.join(a['ids'])}) seit {a['bis']}" for a in abgelaufen]
    zeilen.append(f"== Nur Entwicklung und Test: {len(entwicklung)} (macht den Lauf nicht rot) ==")
    zeilen += [f"  · {t}" for t in sorted(set(entwicklung))]
    zeilen.append(f"== Ungenutzte Ausnahmen: {len(ungenutzt)} (gehören gelöscht) ==")
    zeilen += [f"  · {a['paket']} ({', '.join(a['ids'])})" for a in ungenutzt]
    rot = bool(neu or abgelaufen)
    zeilen.append("✗ Audit rot — neue Laufzeit-Funde bewerten oder anheben." if rot else "✓ keine unbewerteten Laufzeit-Funde")
    return (1 if rot else 0), "\n".join(zeilen)


def main(argv: list[str]) -> int:
    if len(argv) < 4:
        print(__doc__)
        return 2
    osv = json.loads(Path(argv[1]).read_text(encoding="utf-8"))
    datei = tomllib.loads(Path(argv[2]).read_text(encoding="utf-8"))
    ausnahmen = datei.get("ausnahme", [])
    werkzeug = frozenset(datei.get("werkzeug", {}).get("lockfiles", []))
    for a in ausnahmen:
        fehlt = {"ids", "paket", "grund", "bis"} - a.keys()
        if fehlt:
            raise SystemExit(f"Ausnahme {a.get('paket', '?')} ohne {', '.join(sorted(fehlt))}")
        if not isinstance(a["bis"], dt.date):
            raise SystemExit(f"Ausnahme {a['paket']}: 'bis' muss ein Datum sein (JJJJ-MM-TT, ohne Anführungszeichen)")
        if (a["bis"] - dt.date.today()).days > 366:
            raise SystemExit(f"Ausnahme {a['paket']}: höchstens ein Jahr — eine Einstufung veraltet")
    heute = dt.date.today()
    if "--heute" in argv:
        heute = dt.date.fromisoformat(argv[argv.index("--heute") + 1])
    code, bericht = bewerten(osv, ausnahmen, Path(argv[3]), heute, werkzeug)
    print(bericht)
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv))
