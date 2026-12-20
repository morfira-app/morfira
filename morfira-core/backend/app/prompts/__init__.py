"""Prompt templating: a single render engine with a variable catalog and
named reusable templates (ADR-012). The core renders all prompt text through
``render`` — no scattered ``str.replace`` for variables."""

from app.prompts.engine import (
    TemplateContext,
    register_template_variable,
    render,
    variable_catalog,
)
from app.prompts.service import (
    PromptTemplateService,
    get_prompt_template_service,
    init_prompt_template_service,
    render_prompt,
    reset_prompt_template_service,
)

__all__ = [
    "TemplateContext",
    "register_template_variable",
    "render",
    "variable_catalog",
    "PromptTemplateService",
    "get_prompt_template_service",
    "init_prompt_template_service",
    "render_prompt",
    "reset_prompt_template_service",
]
