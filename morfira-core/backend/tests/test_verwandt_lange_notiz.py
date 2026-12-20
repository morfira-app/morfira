"""“Related” for long notes.

Measured on the instance (2026-11-02): the reference proposals of a long note took 14 to
over 20 seconds — and thereby ran into the connector's time limit, so that "Related" silently
showed "no similar note". The whole text went into `retrieve()` as the question; the lexical channel
built an OR query over a thousand terms from it (22 s with 1021 terms, 0.2 s with 178).
"""

from typing import Any

from app.knowledge import notes
from app.knowledge.notes import SIMILARITY_QUERY_CHARS, similarity_query
from app.knowledge.vector_store import LEXICAL_MAX_TERMS, lexical_terms
from tests.conftest import ADMIN_HEADERS
from tests.test_notes import NOTES, _collection, _note

#: A pasted document: a thousand different words.
DOKUMENT = " ".join(f"begriff{i}" for i in range(1000))


def test_ein_eingefuegtes_dokument_traegt_hoechstens_die_obergrenze():
    terms = lexical_terms(DOKUMENT)
    assert len(terms) == LEXICAL_MAX_TERMS
    # The first words stay — in a question the load-bearing ones are mostly at the front.
    assert terms[:3] == ["begriff0", "begriff1", "begriff2"]


def test_eine_frage_bleibt_unberuehrt():
    assert lexical_terms("Wie lange gilt die Gewährleistung beim Dach?") == [
        "wie",
        "lange",
        "gilt",
        "die",
        "gewährleistung",
        "beim",
        "dach",
    ]


def test_die_aehnlichkeitsfrage_beginnt_mit_titel_und_ueberschriften():
    body = (
        "---\nstatus: offen\n---\n# Dachsanierung Meier\n\nVorrede über das Wetter.\n\n"
        "## Material\n\nZiegel.\n\n## Termine\n\nMärz."
    )
    frage = similarity_query("Dachsanierung Meier", body)
    assert frage.startswith("Dachsanierung Meier\nDachsanierung Meier\nMaterial\nTermine\n")
    assert "status: offen" not in frage
    assert "Vorrede über das Wetter." in frage


def test_die_aehnlichkeitsfrage_einer_langen_notiz_ist_gekuerzt():
    assert len(similarity_query("Lang", DOKUMENT * 3)) == SIMILARITY_QUERY_CHARS
    assert similarity_query("Nur Titel", None) == "Nur Titel"


def test_verwandt_fragt_mit_der_kurzen_frage_nicht_mit_dem_ganzen_text(client, monkeypatch):
    _collection(client)
    lang = _note(client, "Lange Notiz", "# Lange Notiz\n\n" + DOKUMENT).json()

    gefragt: list[str] = []
    echtes_retrieve = notes.retrieve

    async def mitschreiben(collection: str, query: str, **kwargs: Any) -> Any:
        gefragt.append(query)
        return await echtes_retrieve(collection, query, **kwargs)

    monkeypatch.setattr(notes, "retrieve", mitschreiben)
    antwort = client.get(f"{NOTES}/{lang['id']}/link-suggestions", headers=ADMIN_HEADERS)

    assert antwort.status_code == 200
    assert len(gefragt) == 1
    assert gefragt[0].startswith("Lange Notiz\n")
    assert len(gefragt[0]) <= SIMILARITY_QUERY_CHARS


def test_eine_kurze_notiz_fragt_mit_titel_und_ganzem_text(client, monkeypatch):
    _collection(client)
    kurz = _note(client, "Kurz", "apfel birne obst").json()
    gefragt: list[str] = []
    echtes_retrieve = notes.retrieve

    async def mitschreiben(collection: str, query: str, **kwargs: Any) -> Any:
        gefragt.append(query)
        return await echtes_retrieve(collection, query, **kwargs)

    monkeypatch.setattr(notes, "retrieve", mitschreiben)
    client.get(f"{NOTES}/{kurz['id']}/link-suggestions", headers=ADMIN_HEADERS)
    assert gefragt == ["Kurz\napfel birne obst"]
