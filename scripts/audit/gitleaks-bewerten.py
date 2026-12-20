#!/usr/bin/env python3
"""Assesses the findings of gitleaks: known dummy or new secret.

The secret scan of the CI (`.github/workflows/ci.yml`, job `geheimnisse`) runs gitleaks over the
checked-in tree. Some findings are intended: tests need key dummies to check
that real keys do not get into the log or into a response, and a few comments
look like an assignment to the rule `generic-api-key`. These findings are in
`gitleaks-bekannt.txt`, one line `rule<TAB>file` per finding. A file that is found several times
appears several times.

Counting is per rule and file, not per line: line numbers shift with every change
to the file, and a list that has to be updated constantly is eventually accepted unchecked.

The run turns red (exit 1) if

- gitleaks reports a finding that the list does not know (also another one in an already
  known file), or
- the list names a finding that gitleaks no longer finds in an existing file. An
  outdated entry would otherwise hide a later real secret in the same file.

Entries for files that do not exist in the scanned tree do not count as outdated: the
published state leaves out some files (e.g. `CLAUDE.md`), the list applies to both.

  Usage: gitleaks-bewerten.py <gitleaks.json> <gitleaks-bekannt.txt> <tree>

"""

from __future__ import annotations

import collections
import json
import sys
from pathlib import Path

PRAEFIX = "/src/"  # this is how the CI step mounts the tree into the container


def bekannte_lesen(pfad: Path) -> collections.Counter[tuple[str, str]]:
    bekannt: collections.Counter[tuple[str, str]] = collections.Counter()
    for nr, zeile in enumerate(pfad.read_text(encoding="utf-8").splitlines(), 1):
        if not zeile.strip() or zeile.startswith("#"):
            continue
        teile = zeile.split("\t")
        if len(teile) != 2 or not all(t.strip() for t in teile):
            sys.exit(f"✗ {pfad}:{nr}: erwartet „Regel<TAB>Datei“, gelesen: {zeile!r}")
        bekannt[(teile[0], teile[1])] += 1
    return bekannt


def main(argv: list[str]) -> int:
    if len(argv) != 4:
        print(__doc__.strip().splitlines()[-1].strip(), file=sys.stderr)
        return 2
    bericht, liste, baum = Path(argv[1]), Path(argv[2]), Path(argv[3])

    try:
        funde_roh = json.loads(bericht.read_text(encoding="utf-8"))
    except (OSError, ValueError) as err:
        print(f"✗ Bericht nicht lesbar ({bericht}): {err}")
        return 1
    if not isinstance(funde_roh, list):
        print(f"✗ Bericht ist keine Liste von Funden ({bericht})")
        return 1

    zeilen: dict[tuple[str, str], list[int]] = collections.defaultdict(list)
    for f in funde_roh:
        datei = str(f["File"]).removeprefix(PRAEFIX)
        zeilen[(f["RuleID"], datei)].append(int(f.get("StartLine", 0)))
    funde = collections.Counter({k: len(v) for k, v in zeilen.items()})
    bekannt = bekannte_lesen(liste)

    neu = funde - bekannt
    veraltet = collections.Counter(
        {k: n for k, n in (bekannt - funde).items() if (baum / k[1]).is_file()}
    )

    print(f"gitleaks: {funde.total()} Funde, davon {(funde & bekannt).total()} bekannte Attrappen")
    for (regel, datei), n in sorted(neu.items(), key=lambda t: t[0][1]):
        stellen = ", ".join(str(z) for z in sorted(zeilen[(regel, datei)]))
        print(f"  ✗ neu: {regel} in {datei} ({n}× mehr als bekannt; Zeilen {stellen})")
    for (regel, datei), n in sorted(veraltet.items(), key=lambda t: t[0][1]):
        print(f"  ✗ veraltet: {regel} in {datei} — {n}× in der Liste, aber nicht mehr gefunden")

    if neu:
        print(
            "\nEin echtes Geheimnis: entfernen und den Schlüssel widerrufen — er steht im Verlauf.\n"
            "Eine Attrappe oder ein Fehlalarm: als Zeile „Regel<TAB>Datei“ in "
            f"{liste} eintragen."
        )
    if veraltet:
        print(f"\nVeraltete Zeilen aus {liste} löschen.")
    return 1 if neu or veraltet else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
