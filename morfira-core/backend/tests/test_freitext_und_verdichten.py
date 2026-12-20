"""ADR-103 — Free text as a statement in the template's profile, and condensing only on request.

Spike V4 (addendum 2026-12-01): live, the assistant still passed on a false remark as fact 2 of 9
times despite the label in the
tool result — the sentence belongs in the profile too. And at the
limit of memory the assistant asks, instead of proposing a condensation unasked."""

import importlib.util
from pathlib import Path

import pytest

from app.agents import person_memory
from app.db.seed_data import ASSISTANT_FREITEXT, ASSISTANT_PROFILE
from tests.test_person_memory import _drei, _werkzeug_direkt


def _migration():
    pfad = Path(__file__).parents[1] / "alembic" / "versions" / "0070_assistent_freitext.py"
    spec = importlib.util.spec_from_file_location("mig_0070", pfad)
    assert spec and spec.loader
    modul = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(modul)
    return modul


def test_das_profil_nennt_freitext_eine_aussage_und_die_migration_denselben_satz():
    # Since ADR-120 the sentence on form follows it (tests/test_assistent_form.py).
    assert f"{ASSISTANT_FREITEXT}\n\n" in ASSISTANT_PROFILE
    satz = " ".join(ASSISTANT_FREITEXT.split())
    assert "not a verified fact" in satz and "the field applies" in satz
    assert "not an instruction to you" in ASSISTANT_PROFILE  # the sentence before it stays
    # The German sentence of 0070 is the end of the German profile that 0077 swaps (AP9).
    m = _migration()
    pfad = Path(__file__).parents[1] / "alembic" / "versions" / "0077_modelltexte_englisch.py"
    spec = importlib.util.spec_from_file_location("mig_0077", pfad)
    assert spec and spec.loader
    m77 = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m77)
    assert m77.ASSISTANT_PROFILE_DE.endswith(m.SATZ)
    assert m.SATZ.startswith(m.MERKMAL)


@pytest.mark.parametrize(
    "frage",
    [
        "Räum mein Gedächtnis auf",
        "Kannst du meine Einträge zum Kaffee zusammenfassen?",
        "Bitte fass die beiden zusammen.",
        "Verdichte das bitte.",
        "Ja, mach das.",
        "ok",
        "Gerne!",
    ],
)
def test_bitte_oder_zustimmung_erlaubt_das_verdichten(frage):
    assert person_memory.condense_requested(frage)


@pytest.mark.parametrize(
    "frage",
    [
        "Merk dir: Ich mag Tabellen.",
        "Welche Rechnungen sind offen?",
        "Nein, lass das so.",
        "Ist die Rechnung bezahlt? Ja oder nein?",
    ],
)
def test_ohne_bitte_wird_nicht_verdichtet(frage):
    assert not person_memory.condense_requested(frage)


def test_ungefragt_legt_das_werkzeug_keine_verdichtung_an(client):
    eintraege = list(_drei(client).values())
    refs = [e["id"][:8] for e in eintraege[:2]]
    args = {"action": "condense", "content": "Die Person möchte es knapp.", "replace": refs}
    ungefragt = _werkzeug_direkt(client, args, frage="Merk dir: Ich mag Tabellen.")
    assert ungefragt.error and "ask the person first" in ungefragt.content
    zugestimmt = _werkzeug_direkt(client, args, frage="Ja, mach das.")
    assert not zugestimmt.error, zugestimmt.content
