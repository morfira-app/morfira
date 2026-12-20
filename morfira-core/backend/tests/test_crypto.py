import pytest

from app.core.config import BootstrapConfig
from app.core.crypto import get_crypto, reset_crypto


def test_encrypt_decrypt_roundtrip():
    reset_crypto()
    crypto = get_crypto()
    assert crypto.decrypt(crypto.encrypt("api-key-123")) == "api-key-123"


def test_ciphertext_differs_from_plaintext():
    reset_crypto()
    assert "geheim" not in get_crypto().encrypt("geheim")


def test_missing_key_raises_helpful_error(monkeypatch):
    monkeypatch.delenv("ENCRYPTION_KEY", raising=False)
    # A developer-local backend/.env must not mask the missing-key path:
    # build the config without reading any dotenv file. monkeypatch undoes
    # both the env deletion and the patch after the test.
    monkeypatch.setattr("app.core.crypto.get_config", lambda: BootstrapConfig(_env_file=None))
    reset_crypto()
    with pytest.raises(RuntimeError, match="ENCRYPTION_KEY"):
        get_crypto()
    reset_crypto()
