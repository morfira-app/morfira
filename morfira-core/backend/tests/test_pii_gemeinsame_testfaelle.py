"""Guard (ADR-040): Core's PII detection passes the suite's shared test cases.

The file `shared/pii/erkennung-testfaelle.json` at the suite root is the one truth about
what counts as a phone number, IBAN, credit card, email or IP address — Core (this test) and the
TypeScript port in Apps both run against it. The occasion was spike V4: on a production instance
every `phone` hit was a date, a byte size or a timestamp, and eight timestamps passed the Luhn
check as `credit_card`.

The file lies outside `morfira-core/`; CI checks out the whole repo and starts the
tests in `morfira-core/backend`, the path applies there as locally. If it is missing, even
collecting the tests fails — a skipped guard would be none.
"""

from __future__ import annotations

import json
import re
import time
from pathlib import Path
from typing import Any

import pytest

from app.gateway import pii

SUITE_ROOT = Path(__file__).resolve().parents[3]
FAELLE_DATEI = SUITE_ROOT / "shared" / "pii" / "erkennung-testfaelle.json"
CI_WORKFLOW = SUITE_ROOT / ".github" / "workflows" / "ci.yml"

DATEN: dict[str, Any] = json.loads(FAELLE_DATEI.read_text(encoding="utf-8"))
FAELLE: list[dict[str, Any]] = DATEN["cases"]


def test_die_datei_traegt_positiv_und_negativfaelle() -> None:
    # Without this assertion the parametrized test would be pointlessly green on an empty list.
    positiv = [f for f in FAELLE if f["expect"]]
    negativ = [f for f in FAELLE if not f["expect"]]
    assert len(FAELLE) >= 60
    assert len(positiv) >= 30 and len(negativ) >= 30
    ids = [f["id"] for f in FAELLE]
    assert len(ids) == len(set(ids)), "doppelte Fall-IDs"
    for fall in FAELLE:
        assert set(fall["types"]) <= set(DATEN["types"]), fall["id"]
        for treffer in fall["expect"]:
            assert treffer["type"] in fall["types"], fall["id"]
            assert treffer["value"] in fall["text"], fall["id"]


def test_typen_und_vorrang_stimmen_mit_core_ueberein() -> None:
    # The order is the precedence on overlap (IBAN before phone) — it too is a contract.
    assert tuple(DATEN["types"]) == pii.PII_TYPES


@pytest.mark.parametrize("fall", FAELLE, ids=[f["id"] for f in FAELLE])
def test_erkennung_entspricht_dem_gemeinsamen_fall(fall: dict[str, Any]) -> None:
    text = fall["text"]
    gefunden = [
        {"type": m.type, "value": text[m.start : m.end]}
        for m in pii.detect(text, tuple(fall["types"]))
    ]
    assert gefunden == fall["expect"], fall.get("note")


def _pfadfilter() -> dict[str, re.Pattern[str]]:
    """The path filters of the `changes` job: name per position from `emit()`, pattern from the
    call."""
    text = CI_WORKFLOW.read_text(encoding="utf-8")
    positionen = sorted(re.findall(r'echo "(\w+)=\$(\d)"', text), key=lambda x: x[1])
    namen = [name for name, _ in positionen]
    muster = re.findall(r"\"\$\(hit '([^']+)'\)\"", text)
    assert len(namen) == len(muster) >= 2, "Aufbau des changes-Jobs nicht erkannt"
    return {name: re.compile(m) for name, m in zip(namen, muster, strict=True)}


def test_eine_aenderung_an_den_faellen_loest_core_und_apps_aus() -> None:
    # "Guards must trigger": if someone changes only the cases, both gates must run — otherwise
    # one side silently runs away from the other. Whoever changes ci.yml gets all gates, so
    # this test too.
    filter_ = _pfadfilter()
    pfad = FAELLE_DATEI.relative_to(SUITE_ROOT).as_posix()
    assert filter_["core_backend"].search(pfad)
    assert filter_["apps"].search(pfad)


def test_lange_ziffernfolge_blockiert_den_worker_nicht() -> None:
    # The search for the longest valid prefix ran backwards and re-checked the whole prefix
    # at every group boundary — quadratic. "0171 12 12 12 …" over ~40,000 groups (a long
    # RAG context) held a worker for ~12 s; now it stops after 17 digits (ADR-040).
    text = "0171 " + "12 " * 40_000
    beginn = time.perf_counter()
    treffer = pii.detect(text, ("phone",))
    dauer = time.perf_counter() - beginn
    assert [text[m.start : m.end] for m in treffer] == ["0171 12 12 12 12 12"]
    assert dauer < 0.5, f"{dauer:.2f} s für eine lange Ziffernfolge"
