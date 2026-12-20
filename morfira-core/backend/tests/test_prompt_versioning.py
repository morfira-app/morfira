"""Prompt-template versioning: a snapshot per save + restore of a prior version."""

from tests.conftest import ADMIN_HEADERS

PT = "/api/v1/admin/prompt-templates"


def _create(client, name: str, body: str) -> dict:
    res = client.post(PT, headers=ADMIN_HEADERS, json={"name": name, "body": body})
    assert res.status_code == 201, res.text
    return res.json()


def _versions(client, template_id: str) -> list[dict]:
    return client.get(f"{PT}/{template_id}/versions", headers=ADMIN_HEADERS).json()


def test_create_snapshots_version_one(client):
    template = _create(client, "greeting", "Hallo v1")
    versions = _versions(client, template["id"])
    assert len(versions) == 1
    assert versions[0]["version"] == 1
    assert versions[0]["body"] == "Hallo v1"


def test_update_appends_a_version(client):
    template = _create(client, "greeting", "Hallo v1")
    client.put(f"{PT}/{template['id']}", headers=ADMIN_HEADERS, json={"body": "Hallo v2"})
    versions = _versions(client, template["id"])
    assert [v["version"] for v in versions] == [2, 1]  # newest first
    assert versions[0]["body"] == "Hallo v2"


def test_restore_sets_body_and_records_new_version(client):
    template = _create(client, "greeting", "Hallo v1")
    tid = template["id"]
    client.put(f"{PT}/{tid}", headers=ADMIN_HEADERS, json={"body": "Hallo v2"})

    restored = client.post(f"{PT}/{tid}/versions/1/restore", headers=ADMIN_HEADERS).json()
    assert restored["body"] == "Hallo v1"

    versions = _versions(client, tid)
    assert [v["version"] for v in versions] == [3, 2, 1]
    assert versions[0]["body"] == "Hallo v1"  # v3 == restored content of v1

    live = next(t for t in client.get(PT, headers=ADMIN_HEADERS).json() if t["name"] == "greeting")
    assert live["body"] == "Hallo v1"


def test_restore_unknown_version_is_404(client):
    template = _create(client, "greeting", "x")
    res = client.post(f"{PT}/{template['id']}/versions/99/restore", headers=ADMIN_HEADERS)
    assert res.status_code == 404


def test_get_single_version_snapshot(client):
    template = _create(client, "greeting", "Hallo v1")
    tid = template["id"]
    client.put(f"{PT}/{tid}", headers=ADMIN_HEADERS, json={"body": "Hallo v2"})

    res = client.get(f"{PT}/{tid}/versions/1", headers=ADMIN_HEADERS)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["version"] == 1
    assert body["snapshot"]["body"] == "Hallo v1"  # the diff-before-restore content


def test_get_unknown_version_is_404(client):
    template = _create(client, "greeting", "x")
    res = client.get(f"{PT}/{template['id']}/versions/99", headers=ADMIN_HEADERS)
    assert res.status_code == 404
