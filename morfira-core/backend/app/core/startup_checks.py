"""Production startup guard: collects ALL missing/insecure mandatory
values and refuses to start in production (pure + tested).

**Production is everything that is not explicitly development (ADR-038).** The guard hung on
`ENVIRONMENT == "production"` — a typo (`prod`, `Production`) switched it off completely.
Reversed as in Apps (`isProductionEnv`, Apps ADR 0163): only the values in `DEV_ENVIRONMENTS`
are exempt, whoever mistypes gets the stricter treatment.

The bundle starts Core out of the box with `ENVIRONMENT=development` (`CORE_ENVIRONMENT` in the
`.env`)
— this file does not change that, otherwise every instance without the prod overlay would face a
startup ban. There the same points count as a **warning** in the log (`collect_startup_warnings`):
an instance with dev keys should say so at startup, even if it may run.
"""

import re

from app.core.config import BootstrapConfig

DEV_API_KEY = "dev-api-key"
DEV_ADMIN_KEY = "dev-admin-key"

#: Minimum length of the access keys (ADR-055): `bootstrap.sh` generates 64 hex characters; below
#: that
#: lies everything a human makes up — and the admin key is code execution.
MIN_KEY_LENGTH = 32

#: Placeholders from templates (`.env.morfira.example` carries `change-me`). Whoever copies the file
#: instead of letting `bootstrap.sh` run had a key that everyone knows (ADR-055).
_PLATZHALTER = re.compile(r"^change[-_ ]?me", re.IGNORECASE)


def is_placeholder(value: str) -> bool:
    return bool(_PLATZHALTER.match(value.strip()))


def _key_problem(name: str, value: str, dev_default: str) -> str | None:
    """At most one finding per key — the dev default is also too short, it is reported as
    dev default because that is the cause."""
    if value == dev_default:
        return f"{name} is the insecure dev default — set your own key"
    if is_placeholder(value):
        return f"{name} is a placeholder — generate your own key (openssl rand -hex 32)"
    if len(value) < MIN_KEY_LENGTH:
        return f"{name} is too short (at least {MIN_KEY_LENGTH} characters)"
    return None


#: Environments in which dev defaults are intended. **Everything else counts as production.**
DEV_ENVIRONMENTS = frozenset({"development", "test", ""})


def is_production_env(environment: str | None) -> bool:
    return (environment or "").strip().lower() not in DEV_ENVIRONMENTS


def _insecure_points(config: BootstrapConfig) -> list[str]:
    issues: list[str] = []
    for name, value, dev_default in (
        ("API_KEY", config.api_key, DEV_API_KEY),
        ("ADMIN_API_KEY", config.admin_api_key, DEV_ADMIN_KEY),
    ):
        problem = _key_problem(name, value, dev_default)
        if problem:
            issues.append(problem)
    if not config.encryption_key:
        issues.append("ENCRYPTION_KEY is missing — generate and set a Fernet key")
    elif is_placeholder(config.encryption_key):
        issues.append("ENCRYPTION_KEY is a placeholder — generate and set a Fernet key")
    if config.database_url.startswith("sqlite"):
        issues.append("DATABASE_URL points to SQLite — production requires PostgreSQL")
    if "*" in config.cors_origins:
        issues.append("CORS_ORIGINS contains '*' — configure explicit origins")
    return issues


def collect_startup_issues(config: BootstrapConfig) -> list[str]:
    """Returns a list of human-readable issues; empty in a development environment."""
    if not is_production_env(config.environment):
        return []
    return _insecure_points(config)


def collect_startup_warnings(config: BootstrapConfig) -> list[str]:
    """The same points in a development environment — as a warning, not as a startup ban.

    SQLite is the normal case there (tests, local development) and is therefore not reported."""
    if is_production_env(config.environment):
        return []  # dort entscheidet collect_startup_issues
    return [p for p in _insecure_points(config) if "SQLite" not in p]


def assert_startup_safe(config: BootstrapConfig) -> None:
    issues = collect_startup_issues(config)
    if issues:
        raise RuntimeError(
            f"Startup refused (ENVIRONMENT={config.environment!r} counts as production, "
            "insecure configuration):\n- " + "\n- ".join(issues)
        )
