"""Admin API: operations — health, version, cleanup (K1/K8/K9).

One place for the questions that an operator without an IT department asks: is everything running?
Which version
do I have, and is there a newer one? Is cleanup happening? Mirrors the operations panel of Morfira
(Apps ADR 0047/0048) — three special routes in three places would have made the same target group
search three times.

Router stays thin: no business logic, no `sqlalchemy` (CLAUDE.md, Ruff TID251).
"""

from typing import Any

from fastapi import APIRouter, Depends

from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.maintenance.cleanup import cleanup_status, run_cleanup
from app.maintenance.config_export import exportiere
from app.maintenance.config_import import importiere, vorschau
from app.maintenance.ops import ops_status
from app.maintenance.reencrypt import reencrypt_all
from app.maintenance.update_check import check_for_update, version_info

router = APIRouter(
    prefix="/operations",
    tags=["admin"],
    dependencies=[
        Depends(require_admin_key),
        Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
    ],
)


@router.get("/status")
async def get_status(probe: bool = True) -> dict[str, Any]:
    """Operating state (K1). `probe=false` skips the network calls (embedder/models)."""
    return await ops_status(probe_netz=probe)


@router.get("/version")
async def get_version() -> dict[str, Any]:
    """Which version is running (K8) — without a feed fetch, hence always fast."""
    return version_info()


@router.get("/update-check")
async def get_update_check() -> dict[str, Any]:
    """Is a newer version running? (K8) An unreachable feed is `feed_error`, not an error."""
    return dict(await check_for_update())


@router.post("/reencrypt")
async def post_reencrypt() -> dict[str, Any]:
    """Rewrite the existing data to the current `ENCRYPTION_KEY` (K6).

    Repeatable: `MultiFernet.rotate` is idempotent. Rows that can be opened with **no** known
    key are listed in `unreadable` — they are not overwritten, so that an
    operator learns of it as long as they still have the old environment.
    """
    return await reencrypt_all()


@router.get("/config-export")
async def get_config_export() -> dict[str, Any]:
    """The configuration of this instance as a package (K7 phase 1).

    **Without secrets** (decision E1): every encrypted column stays out, and
    `secrets_to_supply` says which values have to be added on the target instance. The package is
    thus shareable — with a system house, in a support bundle, on a test system.
    """
    return await exportiere()


@router.post("/config-import/preview")
async def post_config_import_preview(paket: dict[str, Any]) -> dict[str, Any]:
    """What an import would do — **without** doing anything (K7 phase 2a).

    Show first, then act: a configuration import touches setups, agents and models on
    which running operations depend. The preview names what would be added, what would be skipped
    (what exists stays, E3), what would **fail** here and which values are
    instance-specific.
    """
    return await vorschau(paket)


@router.post("/config-import")
async def post_config_import(
    paket: dict[str, Any],
    only: str | None = None,
    include_unmatchable: bool = False,
) -> dict[str, Any]:
    """Import the package (K7 phase 2b).

    **What exists wins** (E3) — an import cannot break anything. What fails is
    collected and reported completely at the end, instead of aborting the run: the operator should
    learn everything that was missing, not only the first thing.

    `only` selects object types (comma-separated); `include_unmatchable` includes the objects
    without a
    unique key — every run creates them anew, which is why they otherwise stay out.
    """
    auswahl = [t.strip() for t in only.split(",")] if only else None
    return await importiere(paket, nur=auswahl, mit_unabgleichbaren=include_unmatchable)


@router.get("/cleanup")
async def get_cleanup() -> dict[str, Any]:
    """Latest cleanup runs, effective retention and what is not covered (K9)."""
    return await cleanup_status()


@router.post("/cleanup/run")
async def post_cleanup_run() -> dict[str, Any]:
    """Clean up now (K9).

    Without this button an operator waits up to a day after a changed retention period
    for it to take effect — and until then cannot see whether it is right. Runs through the
    admin prefix and thus automatically into the audit trail.
    """
    counts = await run_cleanup(trigger="manual")
    return {"removed": counts, "removed_total": sum(counts.values())}
