"""Application factory.

`create_app()` never binds a port — tests instantiate it directly.
Startup order (lifespan): logging → migrations → seeds → settings cache.
"""

import asyncio
import logging
from contextlib import asynccontextmanager, suppress

from fastapi import APIRouter, FastAPI

from app.agents.registry import init_agent_registry
from app.api.body_limit import BodySizeLimitMiddleware
from app.api.middleware import (
    AuditTrailMiddleware,
    PrincipalMiddleware,
    RequestIdMiddleware,
    RequestLoggingMiddleware,
)
from app.api.routes.admin_agent_runs import router as admin_agent_runs_router
from app.api.routes.admin_agent_runs import runs_router as admin_agent_active_runs_router
from app.api.routes.admin_agents import router as admin_agents_router
from app.api.routes.admin_approval_rules import router as admin_approval_rules_router
from app.api.routes.admin_auth import router as admin_auth_router
from app.api.routes.admin_autonomy import (
    channels_router,
    contacts_router,
    event_rules_router,
    heartbeat_router,
)
from app.api.routes.admin_budgets import router as admin_budgets_router
from app.api.routes.admin_council import router as admin_council_router
from app.api.routes.admin_eval import router as admin_eval_router
from app.api.routes.admin_knowledge import (
    collections_router,
    notes_router,
    retrieval_router,
    rules_router,
    sources_router,
)
from app.api.routes.admin_mcp import router as admin_mcp_router
from app.api.routes.admin_models import router as admin_models_router
from app.api.routes.admin_monitoring import router as admin_monitoring_router
from app.api.routes.admin_operations import router as admin_operations_router
from app.api.routes.admin_plugins import router as admin_plugins_router
from app.api.routes.admin_prompts import router as admin_prompts_router
from app.api.routes.admin_settings import router as admin_settings_router
from app.api.routes.admin_setups import router as admin_setups_router
from app.api.routes.admin_skills import router as admin_skills_router
from app.api.routes.admin_tools import router as admin_tools_router
from app.api.routes.admin_tracing import router as admin_tracing_router
from app.api.routes.autonomy import router as autonomy_router
from app.api.routes.dynamic import router as dynamic_router
from app.api.routes.feedback import router as feedback_router
from app.api.routes.health import router as health_router
from app.api.routes.ingestion import router as ingestion_router
from app.api.routes.mcp_server import router as mcp_server_router
from app.api.routes.metrics import router as metrics_router
from app.api.routes.morfira_agents import router as morfira_agents_router
from app.api.routes.morfira_memory import router as morfira_memory_router
from app.api.routes.notes import router as end_user_notes_router
from app.api.routes.openai_gateway import router as openai_router
from app.api.routes.sessions import router as sessions_router
from app.autonomy.events import melde_plugin_ladefehler
from app.autonomy.heartbeat import heartbeat_scheduler_loop
from app.core.config import get_config
from app.core.errors import register_error_handlers
from app.core.logging import setup_logging
from app.core.startup_checks import assert_startup_safe, collect_startup_warnings
from app.db.database import dispose_engine, get_session_factory, init_db
from app.db.seed_data import seed_agents, seed_plugins, seed_prompt_templates, seed_settings
from app.db.settings_service import init_settings_service
from app.gateway import execution_modes  # noqa: F401  (registers built-in execution modes)
from app.gateway.resolver import init_setup_resolver
from app.knowledge.sync import sync_scheduler_loop
from app.llm.model_registry import init_model_registry
from app.maintenance.cleanup import cleanup_loop
from app.pluginkernel.registry import init_plugin_registry
from app.prompts import init_prompt_template_service
from app.tools.catalog import sync_tool_catalog


@asynccontextmanager
async def lifespan(app: FastAPI):
    cfg = get_config()
    setup_logging(cfg.log_level)
    assert_startup_safe(cfg)  # refuses insecure production starts
    # In development the same points as a warning — the instance runs, but says so (ADR-038).
    for warnung in collect_startup_warnings(cfg):
        logging.getLogger(__name__).warning("Unsichere Konfiguration: %s", warnung)
    await init_db()
    session_factory = get_session_factory()
    async with session_factory() as session:
        await seed_settings(session)
        await seed_plugins(session)
        await seed_prompt_templates(session)
    service = init_settings_service(session_factory)
    await service.load()
    registry = init_plugin_registry(session_factory)
    await registry.load()
    # Only here, not in `load()`: there the registry holds its lock and the notifiers are not yet
    # instantiated — an event would find no recipient (K4).
    await melde_plugin_ladefehler()
    await sync_tool_catalog()
    # ADR-106: what the previous process executed and did not finish is uncertain — never repeated.
    from app.autonomy.approvals import mark_interrupted

    await mark_interrupted()
    # After the catalog: the gardener template depends on a tool definition that only exists
    # afterwards.
    async with session_factory() as session:
        await seed_agents(session)
    init_model_registry(session_factory)
    init_setup_resolver(session_factory)
    init_agent_registry(session_factory)
    template_service = init_prompt_template_service(session_factory)
    await template_service.load()
    background_tasks: list[asyncio.Task] = []
    # In the background, not awaited: LiteLLM needs ~30 s to load on the installation, and the
    # first AI request after every restart would otherwise pay for that (ADR-054). The start stays
    # fast.
    background_tasks.append(asyncio.create_task(registry.warmup()))
    if service.get_int("sync_scheduler_interval_s", 300) > 0:
        background_tasks.append(asyncio.create_task(sync_scheduler_loop()))
    # Always started: the loop reads `heartbeat_tick_s` itself each round (0 = rests), so that
    # switching off and on takes effect without a restart (ADR-084).
    background_tasks.append(asyncio.create_task(heartbeat_scheduler_loop()))
    if service.get_int("cleanup_interval_hours", 24) > 0:
        background_tasks.append(asyncio.create_task(cleanup_loop()))
    yield
    for task in background_tasks:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task
    await registry.shutdown()
    await dispose_engine()


def create_app() -> FastAPI:
    # The version comes from the bundle (SUITE_VERSION), not from a literal: this one stood
    # at 0.1.0 since the first commit and was the only version statement of the running app.
    app = FastAPI(title="Morfira Core", version=get_config().suite_version, lifespan=lifespan)
    register_error_handlers(app)
    # Added first = inside: log and request id also see the rejected request,
    # but the body is only read behind the boundary (ADR-038).
    app.add_middleware(BodySizeLimitMiddleware)
    app.add_middleware(RequestLoggingMiddleware)
    # Audit trail (S-14) inside the principal guard: `request.state.principal` is then
    # already set, and every modifying admin request passes here — no route forgets it.
    app.add_middleware(AuditTrailMiddleware)
    # Added last = outermost: the ACL scope is restrictive before any route or dependency runs
    # (ADR-018). Auth widens it afterwards for admin / act_as callers.
    app.add_middleware(PrincipalMiddleware)
    # Outermost: the caller's correlation id is set before anything else runs — also
    # before an error handler kicks in. Otherwise the error case of all things would have no thread.
    app.add_middleware(RequestIdMiddleware)
    cors_origins = [o.strip() for o in get_config().cors_origins.split(",") if o.strip()]
    if cors_origins:
        from fastapi.middleware.cors import CORSMiddleware

        app.add_middleware(
            CORSMiddleware,
            allow_origins=cors_origins,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
        )

    app.include_router(health_router)
    app.include_router(metrics_router)
    app.include_router(openai_router)
    app.include_router(morfira_agents_router)
    app.include_router(morfira_memory_router)
    app.include_router(mcp_server_router)
    app.include_router(sessions_router)
    app.include_router(ingestion_router)
    app.include_router(autonomy_router)
    app.include_router(feedback_router)
    app.include_router(end_user_notes_router)
    app.include_router(dynamic_router)

    admin = APIRouter(prefix="/api/v1/admin")
    admin.include_router(admin_operations_router)
    admin.include_router(admin_settings_router)
    admin.include_router(admin_auth_router)
    admin.include_router(admin_plugins_router)
    admin.include_router(admin_prompts_router)
    admin.include_router(admin_models_router)
    admin.include_router(collections_router)
    admin.include_router(rules_router)
    admin.include_router(sources_router)
    admin.include_router(retrieval_router)
    admin.include_router(notes_router)
    admin.include_router(admin_setups_router)
    admin.include_router(admin_tools_router)
    admin.include_router(admin_mcp_router)
    admin.include_router(admin_skills_router)
    admin.include_router(admin_agent_runs_router)
    admin.include_router(admin_agents_router)
    admin.include_router(admin_approval_rules_router)
    admin.include_router(channels_router)
    admin.include_router(event_rules_router)
    admin.include_router(contacts_router)
    admin.include_router(heartbeat_router)
    # Before the monitoring: `/runs/active` would otherwise count there as `/runs/{run_id}` (422
    # instead of a hit).
    admin.include_router(admin_agent_active_runs_router)
    admin.include_router(admin_monitoring_router)
    admin.include_router(admin_council_router)
    admin.include_router(admin_budgets_router)
    admin.include_router(admin_eval_router)
    admin.include_router(admin_tracing_router)
    app.include_router(admin)

    return app


app = create_app()
