"""Wissensgraph W1: authored notes (chunked/embedded) + [[wikilink]] graph + backlinks."""

from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/admin/notes"


def _collection(client, name="vault"):
    setup_collection(client, name)  # registers the fake-embedder plugin + creates the collection


def _note(client, title, body, collection="vault"):
    return client.post(
        NOTES,
        headers=ADMIN_HEADERS,
        json={"collection": collection, "title": title, "body_md": body},
    )


def test_note_is_chunked_and_wikilink_resolves(client):
    _collection(client)
    created = _note(client, "Alpha", "Alpha verweist auf [[Beta]].")
    assert created.status_code == 201, created.text
    alpha = created.json()
    assert alpha["chunk_count"] >= 1  # chunked + embedded → retrievable via the normal pipeline
    assert alpha["outlinks"] == [{"title": "Beta", "to_id": None}]  # dangling: Beta not yet created

    beta = _note(client, "Beta", "Beta-Inhalt.").json()

    # Beta now has a backlink from Alpha (the dangling link was resolved on creation).
    beta_full = client.get(f"{NOTES}/{beta['id']}", headers=ADMIN_HEADERS).json()
    assert [b["title"] for b in beta_full["backlinks"]] == ["Alpha"]

    # Alpha's outlink now points at Beta.
    alpha_full = client.get(f"{NOTES}/{alpha['id']}", headers=ADMIN_HEADERS).json()
    assert alpha_full["outlinks"] == [{"title": "Beta", "to_id": beta["id"]}]


def test_notes_graph_nodes_and_edges(client):
    _collection(client)
    alpha = _note(client, "Alpha", "Alpha verweist auf [[Beta]].").json()
    beta = _note(client, "Beta", "Beta-Inhalt.").json()

    graph = client.get(f"{NOTES}/graph?collection=vault", headers=ADMIN_HEADERS).json()
    assert {node["title"] for node in graph["nodes"]} == {"Alpha", "Beta"}
    assert {"from": alpha["id"], "to": beta["id"]} in graph["edges"]


def test_same_title_updates_in_place(client):
    _collection(client)
    first = _note(client, "Doc", "kurz").json()
    second = _note(client, "Doc", "viel längerer Inhalt hier mit mehr Text").json()
    assert first["id"] == second["id"]  # upsert by title, not a duplicate


def test_graph_expand_pulls_in_linked_neighbour(client):
    _collection(client)
    # top_k=1 so only the closest note (Alpha) is retrieved; Beta arrives only via the link.
    client.put("/api/v1/admin/settings/retriever_top_k", headers=ADMIN_HEADERS, json={"value": "1"})
    _note(client, "Alpha", "aaa abba accb [[Beta]]")
    _note(client, "Beta", "zzz zyzy xzxz einzigartig")
    query = {"collection": "vault", "query": "aaa abba"}

    base = client.post("/api/v1/admin/retrieval-test", headers=ADMIN_HEADERS, json=query).json()
    base_uris = {hit["uri"] for hit in base["hits"]}
    assert "note://alpha" in base_uris
    assert "note://beta" not in base_uris  # no token overlap with the query

    client.put(
        "/api/v1/admin/settings/retriever_graph_expand",
        headers=ADMIN_HEADERS,
        json={"value": "true"},
    )
    expanded = client.post("/api/v1/admin/retrieval-test", headers=ADMIN_HEADERS, json=query).json()
    expanded_uris = {hit["uri"] for hit in expanded["hits"]}
    assert "note://beta" in expanded_uris  # pulled in via Alpha's [[Beta]] link


def test_frontmatter_tags_stored_and_filterable(client):
    _collection(client)
    _note(client, "Getaggt", "---\ntags: [projekt, wichtig]\n---\naaa abba accb inhalt")
    _note(client, "Ohne", "kein frontmatter hier")

    getaggt = next(
        n
        for n in client.get(f"{NOTES}?collection=vault", headers=ADMIN_HEADERS).json()
        if n["title"] == "Getaggt"
    )
    assert getaggt["tags"] == ["projekt", "wichtig"]

    detail = client.get(f"{NOTES}/{getaggt['id']}", headers=ADMIN_HEADERS).json()
    assert detail["tags"] == ["projekt", "wichtig"]

    filtered = client.get(f"{NOTES}?collection=vault&tag=projekt", headers=ADMIN_HEADERS).json()
    assert {n["title"] for n in filtered} == {"Getaggt"}


def test_link_suggestions_by_similarity(client):
    _collection(client)
    apfel = _note(client, "Apfel", "apfel apfel obst suess").json()
    _note(client, "ApfelBirne", "apfel birne obst")  # similar to Apfel
    _note(client, "Auto", "auto motor strasse")  # dissimilar

    suggestions = client.get(
        f"{NOTES}/{apfel['id']}/link-suggestions", headers=ADMIN_HEADERS
    ).json()
    titles = [s["title"] for s in suggestions]
    assert "ApfelBirne" in titles  # similar note suggested
    assert "Apfel" not in titles  # never suggest the note itself

    # After linking ApfelBirne it must no longer be suggested.
    _note(client, "Apfel", "apfel apfel obst suess [[ApfelBirne]]")
    after = client.get(f"{NOTES}/{apfel['id']}/link-suggestions", headers=ADMIN_HEADERS).json()
    assert "ApfelBirne" not in [s["title"] for s in after]


def test_list_and_delete_notes(client):
    _collection(client)
    one = _note(client, "Eins", "x").json()
    _note(client, "Zwei", "y")

    listed = client.get(f"{NOTES}?collection=vault", headers=ADMIN_HEADERS).json()
    assert {n["title"] for n in listed} == {"Eins", "Zwei"}

    assert client.delete(f"{NOTES}/{one['id']}", headers=ADMIN_HEADERS).status_code == 204
    after = client.get(f"{NOTES}?collection=vault", headers=ADMIN_HEADERS).json()
    assert {n["title"] for n in after} == {"Zwei"}
