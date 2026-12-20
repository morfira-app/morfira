"""Incremental filesystem sync: new/changed/deleted detection."""

from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_knowledge_api import setup_collection


def setup_source(client, path: str) -> dict:
    response = client.post(
        "/api/v1/admin/sources",
        headers=ADMIN_HEADERS,
        json={
            "name": "local-docs",
            "collection": "docs",
            "plugin": "filesystem_scan",
            "config": {"path": path, "extensions": [".txt", ".md"]},
        },
    )
    assert response.status_code == 201
    return response.json()


def test_incremental_sync(client, tmp_path):
    setup_collection(client)
    source = setup_source(client, str(tmp_path))
    sync_url = f"/api/v1/sync/{source['id']}"

    (tmp_path / "eins.txt").write_text("Inhalt des ersten Dokuments")
    (tmp_path / "zwei.md").write_text("# Zweites Dokument")
    (tmp_path / "ignored.bin").write_bytes(b"\x00\x01")

    first = client.post(sync_url, headers=ADMIN_HEADERS).json()
    assert first["added"] == 2
    assert first["deleted"] == 0

    # Unchanged second run.
    second = client.post(sync_url, headers=ADMIN_HEADERS).json()
    assert second["unchanged"] == 2
    assert second["added"] == 0

    # Modify one file, delete the other.
    (tmp_path / "eins.txt").write_text("Inhalt wurde geändert")
    (tmp_path / "zwei.md").unlink()
    third = client.post(sync_url, headers=ADMIN_HEADERS).json()
    assert third["updated"] == 1
    assert third["deleted"] == 1

    documents = client.get("/api/v1/documents?collection=docs", headers=API_HEADERS).json()
    assert len(documents) == 1
    assert documents[0]["uri"].endswith("eins.txt")
    assert documents[0]["status"] == "processed"


def test_sync_unknown_source(client):
    response = client.post(
        "/api/v1/sync/00000000-0000-0000-0000-000000000000", headers=ADMIN_HEADERS
    )
    assert response.status_code == 404


def test_source_requires_existing_collection(client):
    response = client.post(
        "/api/v1/admin/sources",
        headers=ADMIN_HEADERS,
        json={"name": "x", "collection": "missing", "plugin": "filesystem_scan"},
    )
    assert response.status_code == 404
