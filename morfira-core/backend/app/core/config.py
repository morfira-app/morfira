"""Bootstrap configuration (ADR-003).

Only values that are needed BEFORE the database connection live here.
Everything else belongs in the `settings` table (see SettingsService)
and must be registered in `app/db/seed_data.py`.
"""

from functools import lru_cache

from pydantic import ValidationInfo, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class BootstrapConfig(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    database_url: str = "postgresql+asyncpg://core:core@localhost:5432/core"
    db_schema: str = "core"
    db_pool_size: int = 10
    db_max_overflow: int = 20

    # Fernet key for secrets stored encrypted in the DB
    encryption_key: str | None = None
    # The **previous** key during a rotation (K6). As long as it is set, the
    # installation reads ciphertexts of both keys and writes with the new one; the re-encryption run
    # (`POST /admin/operations/reencrypt`) catches up the existing data. After that it is removed.
    #
    # Without this second value a change is impossible: a Fernet token does not reveal which
    # key it was created with — whoever sets only the new one loses every secret.
    encryption_key_previous: str | None = None

    # Initial API keys (Phase 1; DB-managed keys come later)
    api_key: str = "dev-api-key"
    admin_api_key: str = "dev-admin-key"
    # Switch off the bootstrap keys (K6) as soon as keys managed in the database
    # are set up (ADR-010 — they win in the provider chain anyway). With that the
    # key from the environment is **rotatable**: create a new DB key, switch over, switch off.
    #
    # The switch is hard: whoever flips it without having a DB admin key locks themselves
    # out and must reset the environment. The operations report states the condition beforehand
    # (`/admin/operations/status`, check `bootstrap_keys`), so that nobody does this blindly.
    bootstrap_keys_enabled: bool = True

    api_host: str = "0.0.0.0"
    api_port: int = 8000

    environment: str = "development"  # development | production
    auto_migrate: bool = True
    log_level: str = "INFO"

    # Comma-separated browser origins; empty = no CORS headers (same-origin
    # deployment behind a reverse proxy). '*' is rejected in production.
    cors_origins: str = ""

    # Plugin directory (deployment-specific filesystem path → bootstrap).
    # Relative paths are resolved against backend/.
    plugins_dir: str = "../plugins"

    # Update visibility (K8): the installed suite version and the feed against which it is checked.
    #
    # The version comes from the **environment**, not from `pyproject.toml` and not from a
    # git SHA in the image: the image does not know the suite repo and its tags — `pyproject`
    # has stood at 0.1.0 since the first commit and was read by nothing. It is set by the
    # bundle (`scripts/lib/suite-version.sh` via `scripts/upgrade.sh`), the same variable that
    # Apps already gets (Apps ADR 0048).
    #
    # An empty value falls back to the default: a `SUITE_VERSION=` in the `.env` must never
    # prevent startup.
    suite_version: str = "dev"
    #: ``off`` switches off the retrieval (``maintenance.update_check.FEED_OFF``) — the same rule as
    #: in
    #: Morfira. An empty value still falls back to the default.
    update_feed_url: str = "https://api.github.com/repos/morfira-app/morfira/releases/latest"

    #: The instance language of the bundle (``MORFIRA_DEFAULT_LOCALE``, the same value Apps gets as
    #: ``DEFAULT_LOCALE``, Apps ADR 0589) — the language a model writes in when neither the request
    #: nor the setting ``default_language`` names one (ADR-112). Here rather than in the settings
    #: table because the installer writes it into `.env` for both halves of the suite at once; empty
    #: means German, so an existing instance keeps its language.
    default_locale: str = ""

    @field_validator("suite_version", "update_feed_url", mode="before")
    @classmethod
    def _leer_ist_default(cls, v: object, info: ValidationInfo) -> object:
        # Take the default from the field instead of repeating it here — a second copy
        # would be exactly the place where the two drift apart.
        if v == "" and info.field_name:
            return cls.model_fields[info.field_name].default
        return v


@lru_cache
def get_config() -> BootstrapConfig:
    return BootstrapConfig()
