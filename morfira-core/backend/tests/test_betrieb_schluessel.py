"""K6: change keys without setting up the instance anew.

Two keys, two situations:

* **`ENCRYPTION_KEY`** was immutable. A Fernet token does not reveal which key it was
  created with — anyone who sets only the new one loses every stored secret, and there is
  no way to notice that beforehand. The operations guide consequently treated it as
  “keep safe, otherwise the secrets are unusable”.
* **The bootstrap admin key** could in fact already be replaced (DB keys win in the
  provider chain, ADR-010), but could not be **switched off** — it kept applying, silently.
"""

import pytest
from cryptography.fernet import Fernet, InvalidToken

from app.core.crypto import CryptoService, reset_crypto
from tests.conftest import ADMIN_HEADERS

OPS = "/api/v1/admin/operations"


# --- The crypto layer ---------------------------------------------------------------------


def test_zwei_schluessel_lesen_einer_schreibt():
    """The core of the rotation: old ciphertexts stay readable, new ones are created with the new
    key. Without that, a change is data loss."""
    alt_key, neu_key = Fernet.generate_key().decode(), Fernet.generate_key().decode()

    nur_alt = CryptoService(alt_key)
    altes_chiffrat = nur_alt.encrypt("geheim")

    beide = CryptoService(neu_key, previous=alt_key)
    assert beide.decrypt(altes_chiffrat) == "geheim", "altes Chiffrat wurde unlesbar"
    assert beide.rotating is True

    # New data is written with the NEW key — the old service can no longer read it.
    neues = beide.encrypt("geheim")
    with pytest.raises(InvalidToken):
        nur_alt.decrypt(neues)


def test_umschreiben_ist_wiederholbar():
    """An aborted run is simply repeated — “already re-keyed?” cannot be read off the
    ciphertext, so the question must not need to be asked."""
    alt_key, neu_key = Fernet.generate_key().decode(), Fernet.generate_key().decode()
    dienst = CryptoService(neu_key, previous=alt_key)
    chiffrat = CryptoService(alt_key).encrypt("geheim")

    einmal = dienst.rotate(chiffrat)
    zweimal = dienst.rotate(einmal)
    assert dienst.decrypt(zweimal) == "geheim"
    # And after the rewrite the new key alone suffices.
    assert CryptoService(neu_key).decrypt(einmal) == "geheim"


def test_ohne_zweiten_schluessel_bleibt_alles_wie_bisher():
    """The normal case must not change — most instances never rotate."""
    key = Fernet.generate_key().decode()
    dienst = CryptoService(key)
    assert dienst.rotating is False
    assert dienst.decrypt(dienst.encrypt("geheim")) == "geheim"


# --- The run over the existing data --------------------------------------------------------


async def test_der_lauf_schreibt_die_drei_spalten_um(client, monkeypatch):
    """After the run the **new key alone** must suffice — otherwise the installation stays
    tied to the old one forever."""
    from app.core import crypto as crypto_modul
    from app.maintenance.reencrypt import reencrypt_all
    from tests.test_openai_gateway import setup_fake_model

    alt_key = Fernet.generate_key().decode()
    neu_key = Fernet.generate_key().decode()

    # A model with a secret, encrypted with the OLD key.
    monkeypatch.setattr(crypto_modul, "_service", CryptoService(alt_key))
    setup_fake_model(client, api_key="secret-key-123")

    # Environment changes: new key, old one still known.
    monkeypatch.setattr(crypto_modul, "_service", CryptoService(neu_key, previous=alt_key))
    ergebnis = await reencrypt_all()

    assert ergebnis["rotated_total"] >= 1, ergebnis
    assert ergebnis["unreadable"] == []
    assert ergebnis["rotated"]["llm_models.api_key_encrypted"] >= 1

    # The new key alone suffices now.
    monkeypatch.setattr(crypto_modul, "_service", CryptoService(neu_key))
    from sqlalchemy import select

    from app.db.database import get_session_factory
    from app.db.models import LlmModel

    async with get_session_factory()() as session:
        zeile = (await session.execute(select(LlmModel))).scalars().first()
    assert zeile is not None
    assert crypto_modul.get_crypto().decrypt(zeile.api_key_encrypted) == "secret-key-123"


async def test_eine_unlesbare_zeile_wird_gemeldet_nicht_ueberschrieben(client, monkeypatch):
    """A run that silently leaves behind rows nobody can open anymore is
    worse than one that fails: the operator must learn of it **while they still have the old
    environment**."""
    from app.core import crypto as crypto_modul
    from app.maintenance.reencrypt import reencrypt_all
    from tests.test_openai_gateway import setup_fake_model

    fremd_key = Fernet.generate_key().decode()
    neu_key = Fernet.generate_key().decode()

    monkeypatch.setattr(crypto_modul, "_service", CryptoService(fremd_key))
    setup_fake_model(client, api_key="secret-key-123")

    # The foreign key is NOT known — the row cannot be opened.
    monkeypatch.setattr(crypto_modul, "_service", CryptoService(neu_key))
    ergebnis = await reencrypt_all()

    assert ergebnis["unreadable"], "die unlesbare Zeile wurde verschwiegen"
    assert "llm_models" in ergebnis["unreadable"][0]

    # And it stays unchanged, instead of being overwritten with nonsense.
    from sqlalchemy import select

    from app.db.database import get_session_factory
    from app.db.models import LlmModel

    async with get_session_factory()() as session:
        zeile = (await session.execute(select(LlmModel))).scalars().first()
    assert zeile is not None
    assert CryptoService(fremd_key).decrypt(zeile.api_key_encrypted) == "secret-key-123"


def test_die_liste_der_spalten_deckt_jeden_verschluesselten_wert(client):
    """The guard against the silent remainder: if a fourth encrypted column is added and
    nobody registers it, it would stay on the old key on a change — unnoticed, until the
    old key is removed and the installation can no longer open it."""
    from pathlib import Path

    import app.db.models as models_modul
    from app.maintenance.reencrypt import VERSCHLUESSELTE_SPALTEN

    modelle = Path(models_modul.__file__).read_text(encoding="utf-8")
    # Convention: encrypted columns are named `*_encrypted`.
    im_modell = {
        zeile.strip().split(":")[0]
        for zeile in modelle.splitlines()
        if zeile.strip().split(":")[0].endswith("_encrypted")
    }
    abgedeckt = {spalte for _modell, spalte, _name in VERSCHLUESSELTE_SPALTEN}
    assert im_modell <= abgedeckt, (
        f"verschlüsselte Spalten ohne Umschlüsselung: {sorted(im_modell - abgedeckt)}"
    )


# --- The bootstrap key ----------------------------------------------------------------------


def test_der_bootstrap_schluessel_laesst_sich_abschalten(make_client):
    """It used to always apply — even when managed keys had long been set up.
    That made it non-rotatable: a second, silent access stayed open."""
    from app.core.config import get_config

    def aus(_app):
        get_config.cache_clear()
        cfg = get_config()
        cfg.bootstrap_keys_enabled = False

    client = make_client(aus)
    try:
        # The same key that otherwise works is now rejected.
        assert client.get("/api/v1/admin/settings", headers=ADMIN_HEADERS).status_code == 401
    finally:
        get_config.cache_clear()
        reset_crypto()


async def test_die_betriebsauskunft_meldet_den_schluessel_zustand(client):
    """Anyone who wants to switch off should first see whether they have a way back."""
    body = client.get(f"{OPS}/status?probe=false", headers=ADMIN_HEADERS).json()
    keys = next(c for c in body["checks"] if c["name"] == "keys")
    assert keys["status"] in {"ok", "warn"}
    assert keys["data"]["encryption_key_rotating"] is False
    assert keys["data"]["bootstrap_keys_enabled"] is True


def _keys_check(client) -> dict:
    body = client.get(f"{OPS}/status?probe=false", headers=ADMIN_HEADERS).json()
    return next(c for c in body["checks"] if c["name"] == "keys")


def _schluessel(client, name: str, scopes: list[str]) -> None:
    res = client.post(
        "/api/v1/admin/api-keys", headers=ADMIN_HEADERS, json={"name": name, "scopes": scopes}
    )
    assert res.status_code in (200, 201), res.text


async def test_ohne_verwalteten_admin_schluessel_raet_die_auskunft_nicht_zum_abschalten(client):
    """Live on 2026-11-02: next to the bootstrap key there were three managed ones — none with
    `admin`. The check reported “still applies although 3 managed keys exist”; anyone who
    had followed it would have lost every admin access to Core (ADR-065)."""
    _schluessel(client, "morfira-apps", ["api", "act_as"])
    _schluessel(client, "nur-api", ["api"])

    keys = _keys_check(client)
    assert keys["status"] == "ok", keys
    assert "only admin access" in keys["detail"]
    assert keys["key"] == "keysBootstrapOnly"
    assert keys["data"]["db_admin_keys"] == 0
    assert keys["data"]["db_api_keys"] >= 2


async def test_mit_verwaltetem_admin_schluessel_warnt_die_auskunft(client):
    """Only a managed admin key is a way back — then the bootstrap
    key should be switched off, and the report says so."""
    _schluessel(client, "betrieb", ["admin"])

    keys = _keys_check(client)
    assert keys["status"] == "warn", keys
    assert "1 managed admin keys" in keys["detail"]
    assert keys["key"] == "keysBootstrapStillActive"
    assert keys["data"]["db_admin_keys"] == 1
