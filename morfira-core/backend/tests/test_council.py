"""Council mode (ADR-020): configuration, failure tolerance, verifiable consensus, budget.

The guards of this concept live here. Three of them secure promises that distinguish a council from
“asking the same model n times" and that could otherwise be lost silently:
the run survives individual failures, the consensus number is counted rather than guessed, and the
budget falls back to a partial result instead of losing the run.
"""

import json

import pytest

import app.gateway.execution_modes  # noqa: F401  (registers the built-in modes)
import tests.fake_llm as fake_llm
from app.core.errors import ApiError
from app.gateway.council import (
    MAX_MEMBERS,
    MAX_ROUNDS,
    CouncilMember,
    compute_consensus,
    parse_council_config,
)
from app.gateway.execution import execution_mode_names, get_execution_mode
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

BUDGETS_URL = "/api/v1/admin/budgets"


def _members(*ids: str) -> list[dict]:
    return [{"id": i, "label": i.capitalize(), "systemPrompt": f"Du bist {i}."} for i in ids]


def _council_config(**overrides) -> dict:
    return {"processType": "parallel", "members": _members("skeptiker", "optimist"), **overrides}


def _synthesis_json(stances: dict[str, str], **extra) -> str:
    return json.dumps(
        {
            "synthesis": "Zusammengeführte Antwort.",
            "agreements": ["Der Zeitplan ist knapp."],
            "disagreements": ["Ob das Budget reicht."],
            "stances": stances,
            **extra,
        }
    )


def _run(client, slug: str) -> dict:
    response = client.post(
        f"/api/v1/x/{slug}", headers=API_HEADERS, json={"question": "Sollen wir?"}
    )
    assert response.status_code == 200, response.text
    return response.json()


# ── Registration: a mode is a registry entry, not a router intervention ────────


def test_council_mode_is_registered():
    assert "council" in execution_mode_names()
    assert get_execution_mode("council") is not None


def test_setup_with_council_mode_is_accepted(client):
    """The mode whitelist of the setup administration reads the registry — without this link
    a new mode would be registered but could not be created."""
    setup_fake_model(client)
    created = create_setup(client, "rat", mode="council", config=_council_config())
    assert created["mode"] == "council"


# ── Configuration: fail comprehensibly, not in the middle of the run ──────────


def test_config_without_members_is_rejected():
    with pytest.raises(ApiError) as exc:
        parse_council_config({"processType": "parallel"})
    assert exc.value.code == "COUNCIL_CONFIG_INVALID"


def test_config_rejects_duplicate_member_ids():
    with pytest.raises(ApiError) as exc:
        parse_council_config({"members": _members("a") + _members("a")})
    assert "more than once" in exc.value.message


def test_config_rejects_unknown_process_type():
    with pytest.raises(ApiError) as exc:
        parse_council_config({"members": _members("a"), "processType": "telepathie"})
    assert "telepathie" in exc.value.message


def test_hard_limits_cap_members_and_rounds():
    """The design limits lie above everything an approval can allow — otherwise a
    configuration with 50 members over 20 rounds would be a valid way to cripple the instance."""
    with pytest.raises(ApiError):
        parse_council_config({"members": _members(*[f"m{i}" for i in range(MAX_MEMBERS + 1)])})
    with pytest.raises(ApiError):
        parse_council_config(
            {"members": _members("a"), "iterations": {"maxRounds": MAX_ROUNDS + 1}}
        )


def test_config_defaults_are_conservative():
    config = parse_council_config({"members": _members("a", "b")})
    assert config.process_type == "parallel"
    assert config.max_rounds == 1  # no more rounds than were explicitly requested
    assert config.output_format == "synthesis"


# ── Consensus: counted, not guessed ──────────────────────────────────────────


def _m(member_id: str, weight: float = 1.0) -> CouncilMember:
    return CouncilMember(id=member_id, label=member_id, weight=weight)


def test_consensus_is_the_share_of_the_largest_stance():
    members = (_m("a"), _m("b"), _m("c"), _m("d"))
    stances = {"a": "zustimmend", "b": "zustimmend", "c": "zustimmend", "d": "ablehnend"}
    assert compute_consensus(stances, members) == 0.75


def test_consensus_is_weighted():
    members = (_m("chef", weight=3.0), _m("praktikant", weight=1.0))
    stances = {"chef": "zustimmend", "praktikant": "ablehnend"}
    assert compute_consensus(stances, members) == 0.75


def test_unclear_stances_do_not_count_as_agreement():
    """A vote without a recognizable stance is not agreement. If it counted, every
    council with taciturn members would look unanimous."""
    members = (_m("a"), _m("b"), _m("c"))
    stances = {"a": "zustimmend", "b": "ablehnend", "c": "unklar"}
    assert compute_consensus(stances, members) == 0.5


def test_consensus_is_none_without_any_stance():
    """No number is better than an invented one — whoever branches on it must handle the case."""
    assert compute_consensus({}, (_m("a"),)) is None
    assert compute_consensus({"a": "unklar"}, (_m("a"),)) is None


# ── Run: the result carries the raw data ─────────────────────────────────────


def test_council_run_returns_every_member_and_the_synthesis(client):
    setup_fake_model(client)
    create_setup(client, "rat", mode="council", config=_council_config())
    fake_llm.plan_replies(
        "Skeptische Sicht.",
        "Optimistische Sicht.",
        _synthesis_json({"skeptiker": "ablehnend", "optimist": "zustimmend"}),
    )

    council = _run(client, "rat")["council"]

    said = {t["memberId"]: t["content"] for t in council["turns"]}
    assert said["skeptiker"] == "Skeptische Sicht."
    assert said["optimist"] == "Optimistische Sicht."
    assert council["synthesis"] == "Zusammengeführte Antwort."
    assert council["consensus"] == 0.5
    assert council["agreements"] == ["Der Zeitplan ist knapp."]
    assert council["failed"] == []
    assert council["roundsRun"] == 1


def test_raw_output_keeps_every_voice_in_the_answer(client):
    setup_fake_model(client)
    create_setup(client, "roh", mode="council", config=_council_config(outputFormat="raw"))
    fake_llm.plan_replies("Erste Stimme.", "Zweite Stimme.")

    body = _run(client, "roh")

    assert "Erste Stimme." in body["answer"] and "Zweite Stimme." in body["answer"]
    # `raw` means: no synthesis, so also no consensus value that nobody calculated.
    assert body["council"]["consensus"] is None


def test_broken_synthesis_json_degrades_instead_of_failing(client):
    """A finished deliberation must not be lost because a model gets the brackets
    wrong: text stays, structure is dropped."""
    setup_fake_model(client)
    create_setup(client, "wirr", mode="council", config=_council_config())
    fake_llm.plan_replies("A.", "B.", "Das ist kein JSON, sondern Prosa.")

    council = _run(client, "wirr")["council"]

    assert council["synthesis"] == "Das ist kein JSON, sondern Prosa."
    assert council["consensus"] is None
    assert council["stances"] == {}


def test_synthesis_cannot_invent_members(client):
    """Hallucinated members are dropped — otherwise the consensus number would count votes that
    nobody cast."""
    setup_fake_model(client)
    create_setup(client, "geist", mode="council", config=_council_config())
    fake_llm.plan_replies(
        "A.",
        "B.",
        _synthesis_json(
            {"skeptiker": "zustimmend", "optimist": "zustimmend", "gespenst": "zustimmend"}
        ),
    )

    council = _run(client, "geist")["council"]

    assert set(council["stances"]) == {"skeptiker", "optimist"}


# ── Ausfalltoleranz ──────────────────────────────────────────────────────────


def test_one_failing_member_does_not_abort_the_run(client):
    """A council with one of two votes is a result; one that delivers nothing at all because of an
    unreachable model is not."""
    setup_fake_model(client)
    config = _council_config(
        members=[
            {"id": "da", "label": "Da", "systemPrompt": "x"},
            {"id": "weg", "label": "Weg", "model": "gibt-es-nicht", "systemPrompt": "y"},
        ]
    )
    create_setup(client, "luecke", mode="council", config=config)
    fake_llm.plan_replies("Ich bin da.", _synthesis_json({"da": "zustimmend"}))

    council = _run(client, "luecke")["council"]

    assert council["failed"] == ["weg"]
    ausgefallen = next(t for t in council["turns"] if t["memberId"] == "weg")
    assert "MODEL_NOT_FOUND" in ausgefallen["error"]
    assert council["synthesis"] == "Zusammengeführte Antwort."


def test_all_members_failing_is_an_error_not_an_empty_answer(client):
    """Delivering a total failure as an empty answer would hide it."""
    setup_fake_model(client)
    config = _council_config(
        members=[
            {"id": "a", "label": "A", "model": "fehlt-auch"},
            {"id": "b", "label": "B", "model": "fehlt-ebenfalls"},
        ]
    )
    create_setup(client, "totalausfall", mode="council", config=config)

    response = client.post(
        "/api/v1/x/totalausfall", headers=API_HEADERS, json={"question": "Und nun?"}
    )

    assert response.status_code == 502
    assert response.json()["code"] == "COUNCIL_ALL_MEMBERS_FAILED"


# ── Procedure: what a member may see ─────────────────────────────────────────


def test_parallel_members_do_not_see_each_other(client):
    """The difference between `parallel` and the debate is exactly this visibility.

    `outputFormat: raw` is no accessory here: with synthesis the last request seen would be
    the moderator's, and it gets to see all votes — the test would check nothing.
    """
    setup_fake_model(client)
    create_setup(client, "getrennt", mode="council", config=_council_config(outputFormat="raw"))
    fake_llm.plan_replies("Erste.", "Zweite.")

    _run(client, "getrennt")

    gesehen = " ".join(content for _role, content in fake_llm.received["messages"])
    assert "Erste." not in gesehen


def test_debate_shows_the_previous_round(client):
    setup_fake_model(client)
    config = _council_config(
        processType="sequential_debate", iterations={"maxRounds": 2}, outputFormat="raw"
    )
    create_setup(client, "debatte", mode="council", config=config)
    fake_llm.plan_replies("Runde eins A.", "Runde eins B.", "Runde zwei A.", "Runde zwei B.")

    council = _run(client, "debatte")["council"]

    assert council["roundsRun"] == 2
    assert len(council["turns"]) == 4
    # The last member of the second round must have seen the previous round.
    gesehen = " ".join(content for _role, content in fake_llm.received["messages"])
    assert "Runde eins A." in gesehen


# ── Budget ───────────────────────────────────────────────────────────────────


def test_token_budget_stops_between_rounds_and_keeps_the_partial_result(client):
    """Abort means partial result, not total loss — the calls of the first round are
    paid for, their result must not be forfeited."""
    setup_fake_model(client)
    config = _council_config(
        processType="sequential_debate",
        iterations={"maxRounds": 3},
        outputFormat="raw",
        budget={"maxTokens": 10},  # one round of two members costs 24 tokens in the fake
    )
    create_setup(client, "knapp", mode="council", config=config)
    fake_llm.plan_replies("A1.", "B1.", "A2.", "B2.", "A3.", "B3.")

    council = _run(client, "knapp")["council"]

    assert council["roundsRun"] == 1
    assert "Token-Budget" in council["stoppedReason"]
    assert len(council["turns"]) == 2
    assert {t["content"] for t in council["turns"]} == {"A1.", "B1."}


def test_council_scoped_budget_blocks_before_the_first_call(client):
    """An exhausted council budget should not even trigger the multiplier."""
    setup_fake_model(client)
    create_setup(client, "teuer", mode="council", config=_council_config())
    fake_llm.plan_replies("A.", "B.", _synthesis_json({"skeptiker": "zustimmend"}))
    _run(client, "teuer")  # consumes tokens on the setup slug

    client.post(
        BUDGETS_URL,
        headers=ADMIN_HEADERS,
        json={"scope_type": "council", "scope_ref": "teuer", "limit_tokens": 5, "enforce": True},
    )

    blocked = client.post("/api/v1/x/teuer", headers=API_HEADERS, json={"question": "nochmal?"})

    assert blocked.status_code == 429
    assert blocked.json()["code"] == "BUDGET_EXCEEDED"


def test_a_foreign_council_budget_does_not_block_this_one(client):
    """Positive selection of the scope check: the budget of a foreign council must do nothing
    here."""
    setup_fake_model(client)
    create_setup(client, "meiner", mode="council", config=_council_config())
    client.post(
        BUDGETS_URL,
        headers=ADMIN_HEADERS,
        json={"scope_type": "council", "scope_ref": "fremder", "limit_tokens": 1, "enforce": True},
    )
    fake_llm.plan_replies("A.", "B.", _synthesis_json({"skeptiker": "zustimmend"}))

    assert _run(client, "meiner")["council"]["failed"] == []


# ── Log: the run is verifiable, even without a session ───────────────────────


def _runs_of(client, slug: str) -> list[dict]:
    """Runs via the DB, not via an API — the read endpoint only arrives in phase 2."""
    import asyncio

    from sqlalchemy import select

    from app.db.database import get_session_factory
    from app.db.models import CouncilRun

    async def query():
        async with get_session_factory()() as session:
            rows = (
                (await session.execute(select(CouncilRun).where(CouncilRun.setup_slug == slug)))
                .scalars()
                .all()
            )
            return [
                {
                    "status": r.status,
                    "rounds_run": r.rounds_run,
                    "member_count": r.member_count,
                    "failed_count": r.failed_count,
                    "consensus": r.consensus,
                    "tokens": r.tokens_in + r.tokens_out,
                    "protocol": r.protocol,
                    "error": r.error,
                }
                for r in rows
            ]

    return asyncio.run(query())


def test_every_run_is_logged_with_its_full_protocol(client):
    """Without `session_id` the gateway writes nothing to `chat_history` — the run must
    still be verifiable, otherwise the council budget would be blind for machine callers."""
    setup_fake_model(client)
    create_setup(client, "protokoll", mode="council", config=_council_config())
    fake_llm.plan_replies(
        "Skeptisch.",
        "Optimistisch.",
        _synthesis_json({"skeptiker": "zustimmend", "optimist": "zustimmend"}),
    )

    _run(client, "protokoll")  # deliberately without session_id
    runs = _runs_of(client, "protokoll")

    assert len(runs) == 1
    run = runs[0]
    assert run["status"] == "ok"
    assert run["member_count"] == 2 and run["failed_count"] == 0
    assert run["consensus"] == 1.0
    assert run["tokens"] > 0
    # The raw data lie completely in the log — independent of the output format.
    gesagt = {t["memberId"]: t["content"] for t in run["protocol"]["turns"]}
    assert gesagt["skeptiker"] == "Skeptisch."


def test_a_partial_run_is_marked_as_partial(client):
    """`partial` is not an error, but not a clean run either — the distinction is the
    reason someone looks into the log."""
    setup_fake_model(client)
    config = _council_config(
        members=[
            {"id": "da", "label": "Da"},
            {"id": "weg", "label": "Weg", "model": "gibt-es-nicht"},
        ]
    )
    create_setup(client, "teilweise", mode="council", config=config)
    fake_llm.plan_replies("Ich bin da.", _synthesis_json({"da": "zustimmend"}))

    _run(client, "teilweise")

    run = _runs_of(client, "teilweise")[0]
    assert run["status"] == "partial"
    assert run["failed_count"] == 1


def test_a_total_failure_is_logged_too(client):
    """The total failure in particular is the row you look for later."""
    setup_fake_model(client)
    config = _council_config(
        members=[
            {"id": "a", "label": "A", "model": "fehlt"},
            {"id": "b", "label": "B", "model": "fehlt2"},
        ]
    )
    create_setup(client, "nichts", mode="council", config=config)

    client.post("/api/v1/x/nichts", headers=API_HEADERS, json={"question": "?"})

    run = _runs_of(client, "nichts")[0]
    assert run["status"] == "error"
    assert "No member" in run["error"]


# ── Read endpoints: the look back ────────────────────────────────────────────

RUNS_URL = "/api/v1/admin/council/runs"


def test_runs_endpoint_lists_and_details_a_run(client):
    setup_fake_model(client)
    create_setup(client, "einsicht", mode="council", config=_council_config())
    fake_llm.plan_replies(
        "Skeptisch.",
        "Optimistisch.",
        _synthesis_json({"skeptiker": "geteilt", "optimist": "zustimmend"}),
    )
    _run(client, "einsicht")

    liste = client.get(f"{RUNS_URL}?setup=einsicht", headers=ADMIN_HEADERS)
    assert liste.status_code == 200
    eintrag = liste.json()[0]
    assert eintrag["setup_slug"] == "einsicht"
    assert eintrag["member_count"] == 2
    # The list carries key figures, not the whole deliberation.
    assert "protocol" not in eintrag

    detail = client.get(f"{RUNS_URL}/{eintrag['id']}", headers=ADMIN_HEADERS)
    assert detail.status_code == 200
    gesagt = {t["memberId"]: t["content"] for t in detail.json()["protocol"]["turns"]}
    assert gesagt["optimist"] == "Optimistisch."


def test_runs_endpoint_needs_admin(client):
    assert client.get(RUNS_URL).status_code in (401, 403)


def test_unknown_run_is_a_clean_404(client):
    response = client.get(f"{RUNS_URL}/8f14e45f-ceea-467a-9575-1c0e5cbe4dd0", headers=ADMIN_HEADERS)
    assert response.status_code == 404
    assert response.json()["code"] == "COUNCIL_RUN_NOT_FOUND"


# ── Procedure: moderated and hierarchical ────────────────────────────────────


def test_moderated_forces_a_moderator():
    """The type *is* the moderator — forgetting it here would be a label without effect."""
    config = parse_council_config({"members": _members("a"), "processType": "moderated"})
    assert config.moderator_enabled is True


def test_hierarchical_asks_every_member_about_every_sub_question(client):
    """Deterministic, not agentic: it is fixed beforehand that decomposition happens and that every
    sub-question is handled by every member."""
    setup_fake_model(client)
    config = _council_config(processType="hierarchical", outputFormat="raw")
    create_setup(client, "zerlegt", mode="council", config=config)
    fake_llm.plan_replies(
        json.dumps({"subQuestions": ["Kostet es zu viel?", "Können wir es betreiben?"]}),
        "Kosten: A.",
        "Kosten: B.",
        "Betrieb: A.",
        "Betrieb: B.",
    )

    council = _run(client, "zerlegt")["council"]

    assert council["subQuestions"] == ["Kostet es zu viel?", "Können wir es betreiben?"]
    assert council["roundsRun"] == 2
    assert len(council["turns"]) == 4  # 2 Teilfragen × 2 Mitglieder


def test_hierarchical_falls_back_to_the_whole_question(client):
    """If the decomposition fails, the run behaves like `parallel` instead of failing."""
    setup_fake_model(client)
    config = _council_config(processType="hierarchical", outputFormat="raw")
    create_setup(client, "unzerlegt", mode="council", config=config)
    fake_llm.plan_replies("Das ist kein JSON.", "Stimme A.", "Stimme B.")

    council = _run(client, "unzerlegt")["council"]

    assert council["subQuestions"] == []
    assert len(council["turns"]) == 2


def test_sub_questions_are_capped(client):
    """The decomposition multiplies the effort a second time — without a cap the
    model alone would decide the cost of the run."""
    setup_fake_model(client)
    config = _council_config(members=_members("a"), processType="hierarchical", outputFormat="raw")
    create_setup(client, "viele", mode="council", config=config)
    fake_llm.plan_replies(
        json.dumps({"subQuestions": [f"Teilfrage {i}" for i in range(20)]}),
        *[f"Antwort {i}" for i in range(20)],
    )

    council = _run(client, "viele")["council"]

    assert len(council["subQuestions"]) == 5


# ── Presets: proven roles instead of the same one five times ─────────────────


def test_council_role_templates_are_seeded(client):
    """Variety of roles carries the benefit; providing proven sets is more effective than a warning
    afterwards. They are ordinary prompt templates — no preset entity of their own (E3)."""
    response = client.get("/api/v1/admin/prompt-templates", headers=ADMIN_HEADERS)
    assert response.status_code == 200
    namen = {t["name"] for t in response.json()}
    assert {"council.skeptiker", "council.fuersprecher", "council.richter"} <= namen


def test_a_member_can_take_its_role_from_a_template(client):
    """`promptRef` pulls in the template — the role text lives once, not copied per setup."""
    setup_fake_model(client)
    config = {
        "processType": "parallel",
        "outputFormat": "raw",
        "members": [{"id": "skeptiker", "label": "Skeptiker", "promptRef": "council.skeptiker"}],
    }
    create_setup(client, "mit-vorlage", mode="council", config=config)
    fake_llm.plan_replies("Ich zweifle.")

    _run(client, "mit-vorlage")

    assert "skeptic of the council" in fake_llm.received["system"]


# ── Knowledge context: what the council may see ─────────────────────────────────
#
# Spike V5 asked under whose identity a council reads foreign knowledge stocks.
# The answer was at first “not at all" — a council setup **accepted** collections and
# never evaluated them. These cases record both: that the knowledge context now arrives, and
# that it ends at the same fail-closed boundary as everywhere else (ADR-018).


def _council_with_collection(client, slug: str, *, docs: str = "docs") -> None:
    config = {
        "processType": "parallel",
        "outputFormat": "raw",
        "members": [{"id": "leser", "label": "Leser", "systemPrompt": "Antworte aus dem Kontext."}],
        "iterations": {"maxRounds": 1},
    }
    create_setup(client, slug, mode="council", config=config, collections=[{"collection": docs}])


def _council_sources(client, headers, slug: str) -> set[str]:
    response = client.post(f"/api/v1/x/{slug}", headers=headers, json={"question": "thema"})
    assert response.status_code == 200, response.text
    return {s["uri"] for s in response.json().get("sources", [])}


def test_council_reads_the_collections_configured_on_its_setup(client):
    """Without this the roles deliberated on in-house data they had never seen — and nobody
    got a message about it."""
    from tests.test_acl import _acl_fixture  # sets up collection + documents + model

    _acl_fixture(client)
    _council_with_collection(client, "rat-mit-wissen")
    fake_llm.plan_replies("Gelesen.")

    quellen = _council_sources(client, API_HEADERS, "rat-mit-wissen")

    assert "public.txt" in quellen
    # The context is in the system prompt of each role, not in the question.
    assert "oeffentlich" in fake_llm.received["system"]


def test_council_is_fail_closed_without_an_identity(client):
    """A bare API key carries no identity — the council then sees only public material.

    The permissions are enforced not by the council but by `retrieve` via the request-bound
    principal. Exactly for that reason this case is the proof that the council has not opened a
    path of its own, unchecked, into the knowledge."""
    from tests.test_acl import _acl_fixture

    _acl_fixture(client)
    _council_with_collection(client, "rat-fail-closed")
    fake_llm.plan_replies("Gelesen.")

    assert _council_sources(client, API_HEADERS, "rat-fail-closed") == {"public.txt"}


def test_council_honours_the_end_users_groups(client):
    """With `act_as` and groups the council sees what the end user may see — no more."""
    from tests.test_acl import _acl_fixture, _act_as_key

    _acl_fixture(client)
    _council_with_collection(client, "rat-act-as")
    act_as = _act_as_key(client)

    fake_llm.plan_replies("Gelesen.")
    mit_hr = _council_sources(client, {**act_as, "X-End-User-Groups": "hr"}, "rat-act-as")
    assert mit_hr == {"public.txt", "secret.txt"}

    fake_llm.plan_replies("Gelesen.")
    mit_vertrieb = _council_sources(client, {**act_as, "X-End-User-Groups": "sales"}, "rat-act-as")
    assert mit_vertrieb == {"public.txt"}


def test_a_council_without_collections_retrieves_nothing(client):
    """The normal case stays untouched: no knowledge reference, no search, no sources."""
    setup_fake_model(client)
    create_setup(client, "rat-ohne-wissen", mode="council", config=_council_config())
    fake_llm.plan_replies("A.", "B.", _synthesis_json({"skeptiker": "zustimmend"}))

    body = _run(client, "rat-ohne-wissen")

    assert body.get("sources") is None
    assert body["council"]["sources"] == []
