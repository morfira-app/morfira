"""Fernet encryption for secrets stored in the database.

The only place (besides core/config.py) that touches the bootstrap
ENCRYPTION_KEY. Services encrypt/decrypt exclusively through this module.

**Rotation (K6):** a Fernet token does not reveal which key it was created with — it
carries only the format's version byte. “Already re-keyed?” cannot be read off it,
and a change with only one key makes every existing ciphertext unusable.

`MultiFernet` solves exactly that: it **decrypts** with all keys in turn and
**encrypts** always with the first. That way the installation keeps running with old and new key
at the same time while the re-encryption run goes through the ciphertexts — and whoever switches
over
only later loses nothing.
"""

from cryptography.fernet import Fernet, MultiFernet

from app.core.config import get_config


class CryptoService:
    def __init__(self, key: str, previous: str | None = None):
        schluessel = [Fernet(key.encode())]
        if previous:
            # The order is the promise: new first (that one encrypts), old after
            # (that one is only read with).
            schluessel.append(Fernet(previous.encode()))
        self._fernet = MultiFernet(schluessel)
        self._rotating = bool(previous)

    @property
    def rotating(self) -> bool:
        """Is a rotation running? (Two keys in use.)"""
        return self._rotating

    def encrypt(self, plaintext: str) -> str:
        return self._fernet.encrypt(plaintext.encode()).decode()

    def decrypt(self, token: str) -> str:
        return self._fernet.decrypt(token.encode()).decode()

    def rotate(self, token: str) -> str:
        """Rewrite a ciphertext to the **current** key.

        `MultiFernet.rotate` decrypts with any known key and encrypts
        with the first — idempotent, so safely repeatable if a run aborts.
        """
        return self._fernet.rotate(token.encode()).decode()


_service: CryptoService | None = None


def get_crypto() -> CryptoService:
    global _service
    if _service is None:
        cfg = get_config()
        key = cfg.encryption_key
        if not key:
            raise RuntimeError(
                "ENCRYPTION_KEY is not set — generate one with: "
                'python -c "from cryptography.fernet import Fernet; '
                'print(Fernet.generate_key().decode())"'
            )
        _service = CryptoService(key, cfg.encryption_key_previous)
    return _service


def reset_crypto() -> None:
    global _service
    _service = None
