"""End-to-end knowledge tests: upload → retrieval → RAG answer with sources."""

import io
import json

from tests import fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_openai_gateway import CHAT_URL, setup_fake_model

UPLOAD_URL = "/api/v1/ingestion/upload"


def setup_collection(client, name: str = "docs") -> dict:
    client.post(
        "/api/v1/admin/plugins",
        headers=ADMIN_HEADERS,
        json={
            "name": "fake-embedder",
            "type": "embedder",
            "module_path": "tests.fake_embedder",
            "entrypoint": "FakeEmbedder",
        },
    )
    response = client.post(
        "/api/v1/admin/collections",
        headers=ADMIN_HEADERS,
        json={
            "name": name,
            "embedder_plugin": "fake-embedder",
            "embedding_dim": 8,
            "chunk_size": 200,
            "chunk_overlap": 20,
        },
    )
    assert response.status_code == 201
    return response.json()


def upload_text(client, collection: str, filename: str, text: str) -> dict:
    return client.post(
        UPLOAD_URL,
        headers=ADMIN_HEADERS,  # ingestion is administration (ADR-035)
        data={"collection": collection},
        files={"file": (filename, io.BytesIO(text.encode()), "text/plain")},
    ).json()


def test_upload_and_document_listing(client):
    setup_collection(client)
    result = upload_text(client, "docs", "wissen.txt", "Der Himmel ist blau.")
    assert result["status"] == "added"
    assert result["chunks"] >= 1

    documents = client.get("/api/v1/documents?collection=docs", headers=API_HEADERS).json()
    assert len(documents) == 1
    assert documents[0]["status"] == "processed"
    assert documents[0]["chunk_count"] >= 1


def test_duplicate_detection(client):
    setup_collection(client)
    first = upload_text(client, "docs", "a.txt", "Inhalt eins")
    second = upload_text(client, "docs", "a.txt", "Inhalt eins")
    changed = upload_text(client, "docs", "a.txt", "Inhalt zwei — geändert")
    assert first["status"] == "added"
    assert second["status"] == "unchanged"
    assert changed["status"] == "updated"
    documents = client.get("/api/v1/documents?collection=docs", headers=API_HEADERS).json()
    assert len(documents) == 1


def test_rag_answer_with_sources(client):
    setup_collection(client)
    setup_fake_model(client)
    upload_text(client, "docs", "abc.txt", "aaa abba accb: das Alpha-Dokument")
    upload_text(client, "docs", "xyz.txt", "zzz zyzy xzxz: das Omega-Dokument")

    response = client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={
            "model": "test-model",
            "messages": [{"role": "user", "content": "aaa abba?"}],
            "collection": "docs",
            "top_k": 1,
        },
    )
    assert response.status_code == 200
    body = response.json()
    # The closest source must be the alpha document (letter-profile match).
    assert body["sources"][0]["uri"] == "abc.txt"
    # The fake provider received the RAG system prompt with the context.
    system_content = fake_llm.received["system"]
    assert "Alpha-Dokument" in system_content


def test_rag_streaming_emits_sources(client):
    setup_collection(client)
    setup_fake_model(client)
    upload_text(client, "docs", "abc.txt", "aaa abba accb inhalt")
    sources = None
    with client.stream(
        "POST",
        CHAT_URL,
        headers=API_HEADERS,
        json={
            "model": "test-model",
            "messages": [{"role": "user", "content": "aaa?"}],
            "collection": "docs",
            "stream": True,
        },
    ) as response:
        for line in response.iter_lines():
            if line.startswith("data: ") and line != "data: [DONE]":
                event = json.loads(line[6:])
                if "sources" in event:
                    sources = event["sources"]
    assert sources and sources[0]["uri"] == "abc.txt"


def test_unknown_collection_404(client):
    setup_fake_model(client)
    response = client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={
            "model": "test-model",
            "messages": [{"role": "user", "content": "x"}],
            "collection": "nope",
        },
    )
    assert response.status_code == 404
    assert response.json()["code"] == "COLLECTION_NOT_FOUND"


def test_failed_ingestion_sets_status(client):
    """The embedder drops out AT RUNTIME — ingestion must report that cleanly.

    This test used to point at an embedder that never existed. Since ADR-023 a
    collection no longer accepts such a name; but the case the error handling really
    has to cover remains: the plugin was loaded when the collection was created, and
    disappears later (deactivated, dependency gone after an update, service unreachable).
    """
    angelegt = client.post(
        "/api/v1/admin/collections",
        headers=ADMIN_HEADERS,
        json={"name": "broken", "embedder_plugin": "hash_embedder", "embedding_dim": 8},
    )
    assert angelegt.status_code == 201
    plugins = client.get("/api/v1/admin/plugins", headers=ADMIN_HEADERS).json()
    hash_embedder = next(p for p in plugins if p["name"] == "hash_embedder")
    abgeschaltet = client.put(
        f"/api/v1/admin/plugins/{hash_embedder['id']}",
        headers=ADMIN_HEADERS,
        json={"active": False},
    )
    assert abgeschaltet.status_code == 200
    result = upload_text(client, "broken", "x.txt", "inhalt")
    assert result["status"] == "failed"
    documents = client.get("/api/v1/documents?collection=broken", headers=API_HEADERS).json()
    assert documents[0]["status"] == "failed"
    assert documents[0]["error"]


def test_delete_document_removes_chunks(client):
    setup_collection(client)
    setup_fake_model(client)
    upload_text(client, "docs", "del.txt", "aaa abba zu löschender inhalt")
    documents = client.get("/api/v1/documents?collection=docs", headers=API_HEADERS).json()
    doc_id = documents[0]["id"]
    assert client.delete(f"/api/v1/documents/{doc_id}", headers=ADMIN_HEADERS).status_code == 204
    response = client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={
            "model": "test-model",
            "messages": [{"role": "user", "content": "aaa?"}],
            "collection": "docs",
        },
    )
    assert response.json()["sources"] == []


def test_collection_crud(client):
    created = setup_collection(client, name="crud")
    duplicate = client.post(
        "/api/v1/admin/collections",
        headers=ADMIN_HEADERS,
        json={"name": "crud", "embedder_plugin": "fake-embedder", "embedding_dim": 8},
    )
    assert duplicate.status_code == 409
    updated = client.put(
        f"/api/v1/admin/collections/{created['id']}",
        headers=ADMIN_HEADERS,
        json={"chunk_size": 999},
    )
    assert updated.json()["chunk_size"] == 999
    assert (
        client.delete(
            f"/api/v1/admin/collections/{created['id']}", headers=ADMIN_HEADERS
        ).status_code
        == 204
    )


def test_retrieval_tester(client):
    setup_collection(client)
    setup_fake_model(client)
    upload_text(client, "docs", "alpha.txt", "aaa abba accb: das Alpha-Dokument")
    upload_text(client, "docs", "omega.txt", "zzz zyzy xzxz: das Omega-Dokument")

    response = client.post(
        "/api/v1/admin/retrieval-test",
        headers=ADMIN_HEADERS,
        json={"collection": "docs", "query": "aaa abba"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["hits"][0]["uri"] == "alpha.txt"
    assert 0 <= body["hits"][0]["distance"] <= 2
    assert "score" in body["hits"][0]
    assert "Alpha-Dokument" in body["context"]

    missing = client.post(
        "/api/v1/admin/retrieval-test",
        headers=ADMIN_HEADERS,
        json={"collection": "nope", "query": "x"},
    )
    assert missing.status_code == 404
