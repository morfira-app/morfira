"""First-party setup recipes: ready-to-use compositions for onboarding.

Recipes are code-defined data (like PLUGIN_SEED / SETTINGS_SEED), NOT seeded as active setups — a
setup binds to a live model (and, for RAG, a collection) that only exists once the operator has
configured one. Applying a recipe creates a *real* setup via the normal create path, with the
operator's chosen model/collection plugged in. So a fresh install ships working blueprints without
shipping broken setups."""

from dataclasses import dataclass


@dataclass(frozen=True)
class RecipePrompt:
    type: str  # one of the setup prompt types (system|context|example|constraint)
    content: str


@dataclass(frozen=True)
class SetupRecipe:
    key: str
    name: str
    description: str
    mode: str  # rag|passthrough|tool_calling|agent
    needs_collection: bool
    prompts: tuple[RecipePrompt, ...] = ()
    tools: tuple[str, ...] = ()  # tool_definitions names (must exist when applied)


RECIPES: tuple[SetupRecipe, ...] = (
    SetupRecipe(
        key="faq_bot",
        name="FAQ-Bot",
        description=(
            "Beantwortet Fragen ausschließlich aus einer Wissens-Collection (RAG) und nennt die "
            "Quellen. Braucht ein Modell und eine Collection."
        ),
        mode="rag",
        needs_collection=True,
        prompts=(
            RecipePrompt(
                type="system",
                content=(
                    "You are an FAQ assistant. Answer questions solely on the basis of the "
                    "provided context. If the answer is not in the context, say so honestly and "
                    "do not guess. Name the sources you used."
                ),
            ),
        ),
    ),
    SetupRecipe(
        key="document_triage",
        name="Dokumenten-Triage",
        description=(
            "Klassifiziert eingehende Texte und fasst sie knapp zusammen "
            "(Kategorie + Kurzfassung). Braucht nur ein Modell."
        ),
        mode="passthrough",
        needs_collection=False,
        prompts=(
            RecipePrompt(
                type="system",
                content=(
                    "You triage incoming documents. For each text, output a short category and "
                    "a summary in 1–2 sentences. Answer matter-of-factly."
                ),
            ),
        ),
    ),
    SetupRecipe(
        key="research_agent",
        name="Interner Recherche-Agent",
        description=(
            "Tool-fähiger Agent, der die Wissensbasis durchsucht und Antworten mit Belegen "
            "zusammenstellt. Braucht ein Modell; nutzt das Werkzeug knowledge_search."
        ),
        mode="tool_calling",
        needs_collection=False,
        prompts=(
            RecipePrompt(
                type="system",
                content=(
                    "You are an internal research agent. Use the available tools (e.g. the "
                    "knowledge search) to answer questions, and back your answers with the "
                    "sources you found."
                ),
            ),
        ),
        tools=("knowledge_search",),
    ),
)


def get_recipe(key: str) -> SetupRecipe | None:
    return next((recipe for recipe in RECIPES if recipe.key == key), None)
