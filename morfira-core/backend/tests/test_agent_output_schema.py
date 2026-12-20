"""Per-agent structured output validation (N3)."""

from app.agents.guardrails import validate_output

_SCHEMA = {
    "type": "object",
    "required": ["title", "score"],
    "properties": {"title": {"type": "string"}, "score": {"type": "integer"}},
}


def test_valid_json_matching_schema():
    assert validate_output('{"title": "Hallo", "score": 3}', _SCHEMA) is None


def test_tolerates_json_code_fence():
    fenced = '```json\n{"title": "x", "score": 1}\n```'
    assert validate_output(fenced, _SCHEMA) is None


def test_non_json_is_rejected():
    err = validate_output("Das ist Freitext, kein JSON.", _SCHEMA)
    assert err is not None and "JSON" in err


def test_missing_required_field():
    err = validate_output('{"title": "x"}', _SCHEMA)
    assert err is not None and "score" in err


def test_wrong_type():
    err = validate_output('{"title": "x", "score": "drei"}', _SCHEMA)
    assert err is not None and "score" in err


def test_no_schema_means_no_enforcement():
    assert validate_output("beliebiger Freitext", {}) is None
    assert validate_output("beliebiger Freitext", None) is None
