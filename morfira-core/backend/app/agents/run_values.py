"""The value sets of a booked run — one place (ADR-113, finding B3).

``agent_runs.trigger`` and ``agent_runs.status`` are free text in the database. Until here the
only list of their values was a comment at the model, and it had fallen behind: it named three
triggers while nine were in use. Whoever counts runs (metrics, Morfira's cockpit) needs the whole
set — a value that is missing here is a row that no figure shows.

Guard: ``tests/test_agenten_cockpit.py`` reads every trigger literal in ``app/`` and compares.
"""

#: How a run ended. ``cancelled`` = a human stopped it (ADR-085), never a failure.
STATUS_OK = "ok"
STATUS_ERROR = "error"
STATUS_CANCELLED = "cancelled"
RUN_STATUSES: tuple[str, ...] = (STATUS_OK, STATUS_ERROR, STATUS_CANCELLED)

#: What started a run.
TRIGGER_SUBAGENT = "subagent"
#: ADR-117: the answer to a question of the agent continues its task.
TRIGGER_ANSWER = "answer"
RUN_TRIGGERS: tuple[str, ...] = (
    "chat",  # a setup in agent mode (gateway)
    TRIGGER_SUBAGENT,  # a parent agent delegated
    "heartbeat",  # the agent's own schedule
    "reflection",  # heartbeat phase D
    "event",  # an event rule (`run_agent`)
    "manual",  # administration (test run, heartbeat by hand)
    "morfira",  # a person or a step in Morfira, over the bridge
    "chain",  # a link of an agent chain
    "council",  # a council member
    TRIGGER_ANSWER,  # the answer to the agent's question (ADR-117)
)
