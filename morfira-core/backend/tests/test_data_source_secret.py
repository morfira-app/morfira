"""Encrypted secret config for data sources (enables authenticated connectors)."""

import json
import uuid

from app.core.crypto import get_crypto
from app.db.models import DataSource
from app.knowledge.sync import effective_config
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection


def test_effective_config_merges_decrypted_secret():
    enc = get_crypto().encrypt(json.dumps({"password": "geheim"}))
    source = DataSource(
        name="mail",
        collection_id=uuid.uuid4(),
        plugin="imap_source",
        config={"username": "u", "host": "mail.example"},
        secret_encrypted=enc,
    )
    assert effective_config(source) == {
        "username": "u",
        "host": "mail.example",
        "password": "geheim",
    }


def test_effective_config_without_secret_returns_plain_config():
    source = DataSource(
        name="x", collection_id=uuid.uuid4(), plugin="filesystem_scan", config={"path": "/d"}
    )
    assert effective_config(source) == {"path": "/d"}


def test_create_source_with_secret_never_echoes_it(client):
    setup_collection(client)
    res = client.post(
        "/api/v1/admin/sources",
        headers=ADMIN_HEADERS,
        json={
            "name": "mailbox",
            "collection": "docs",
            "plugin": "filesystem_scan",
            "config": {"host": "mail.example", "username": "u"},
            "secret": {"password": "geheim"},
        },
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["has_secret"] is True
    assert "geheim" not in json.dumps(body)  # secret is write-only, never returned

    listed = client.get("/api/v1/admin/sources", headers=ADMIN_HEADERS).json()
    assert listed[0]["has_secret"] is True
    assert "geheim" not in json.dumps(listed)
