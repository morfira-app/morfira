"""Every operations check carries a message key, and the apps can translate it.

The Core delivers `key` + raw `data` (plus an English `detail` fallback); the apps' frontend
formulates the sentence from `betriebsCheck.detail.core.<key>` in the person's language.
A key that is missing there would show the raw fallback in the wrong language, a key that
nobody uses any more is dead text. This guard ties both files to the code.
"""

from __future__ import annotations

import ast
import json
import re
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
LOCALES = Path(__file__).resolve().parents[3] / "morfira-apps/apps/frontend/src/locales"
# Every module that creates checks with ops.py's `_check(...)` (other modules have unrelated
# helpers of the same name).
QUELLEN = sorted(
    p
    for p in (BACKEND / "app").rglob("*.py")
    if p.name == "ops.py"
    and p.parent.name == "maintenance"
    or "from app.maintenance.ops import" in (t := p.read_text(encoding="utf-8"))
    and "_check" in t
)
OPS = BACKEND / "app/maintenance/ops.py"
PLATZHALTER = re.compile(r"\{\{\s*([\w.]+)\s*\}\}")


def _check_aufrufe(pfad: Path) -> list[ast.Call]:
    baum = ast.parse(pfad.read_text(encoding="utf-8"))
    return [
        n
        for n in ast.walk(baum)
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == "_check"
    ]


def _schluessel() -> set[str]:
    gefunden: set[str] = set()
    for pfad in QUELLEN:
        for aufruf in _check_aufrufe(pfad):
            for kw in aufruf.keywords:
                if kw.arg == "key" and isinstance(kw.value, ast.Constant):
                    gefunden.add(str(kw.value.value))
    return gefunden


def _texte(sprache: str) -> dict[str, str]:
    daten = json.loads((LOCALES / f"{sprache}.json").read_text(encoding="utf-8"))
    # Absent until the texts from the Core's fragment are merged into the language files.
    return dict(daten.get("betriebsCheck", {}).get("detail", {}).get("core", {}))


def test_pfad_zu_den_sprachdateien_stimmt():
    assert OPS in QUELLEN
    assert (LOCALES / "de.json").is_file(), LOCALES


def test_jeder_check_aufruf_hat_einen_literalen_schluessel():
    ohne: list[str] = []
    for pfad in QUELLEN:
        for aufruf in _check_aufrufe(pfad):
            kw = next((k for k in aufruf.keywords if k.arg == "key"), None)
            if kw is None or not isinstance(kw.value, ast.Constant) or not kw.value.value:
                ohne.append(f"{pfad.name}:{aufruf.lineno}")
    assert not ohne, f"_check ohne literales key=: {ohne}"


def test_schluessel_sind_eindeutig():
    alle = [
        str(kw.value.value)
        for pfad in QUELLEN
        for aufruf in _check_aufrufe(pfad)
        for kw in aufruf.keywords
        if kw.arg == "key" and isinstance(kw.value, ast.Constant)
    ]
    doppelt = sorted({k for k in alle if alle.count(k) > 1})
    assert not doppelt, f"Schlüssel mehrfach vergeben: {doppelt}"


@pytest.mark.parametrize("sprache", ["de", "en"])
def test_jeder_schluessel_hat_einen_text(sprache):
    texte = _texte(sprache)
    fehlt = sorted(_schluessel() - set(texte))
    assert not fehlt, f"{sprache}.json: betriebsCheck.detail.core fehlt: {fehlt}"


def test_platzhalter_sind_in_beiden_sprachen_gleich():
    de, en = _texte("de"), _texte("en")
    abweichend = {
        k: (sorted(set(PLATZHALTER.findall(de[k]))), sorted(set(PLATZHALTER.findall(en[k]))))
        for k in _schluessel() & set(de) & set(en)
        if set(PLATZHALTER.findall(de[k])) != set(PLATZHALTER.findall(en[k]))
    }
    assert not abweichend, f"Platzhalter weichen ab (de, en): {abweichend}"


@pytest.mark.parametrize("sprache", ["de", "en"])
def test_kein_text_ist_verwaist(sprache):
    verwaist = sorted(set(_texte(sprache)) - _schluessel())
    assert not verwaist, f"{sprache}.json: Texte ohne Check im Core: {verwaist}"
