from app.db.models import ProcessingRule
from app.knowledge.rules import ChunkDraft, RuleContext, apply_rules, register_rule_action


def _rule(action: str, params: dict, match: dict | None = None, name: str = "r") -> ProcessingRule:
    return ProcessingRule(name=name, action=action, params=params, match=match or {})


def _drafts(*contents: str) -> list[ChunkDraft]:
    return [ChunkDraft(content=c) for c in contents]


def test_filter_exclude():
    rules = [_rule("filter", {"pattern": "geheim", "mode": "exclude"})]
    result = apply_rules(_drafts("alles ok", "streng GEHEIM"), rules, RuleContext())
    assert [c.content for c in result] == ["alles ok"]


def test_filter_include():
    rules = [_rule("filter", {"pattern": "relevant", "mode": "include"})]
    result = apply_rules(_drafts("relevant: ja", "anderes"), rules, RuleContext())
    assert [c.content for c in result] == ["relevant: ja"]


def test_enrich_prefix_suffix():
    rules = [_rule("enrich", {"prefix": "[DOC] ", "suffix": " [END]"})]
    result = apply_rules(_drafts("inhalt"), rules, RuleContext())
    assert result[0].content == "[DOC] inhalt [END]"


def test_weight_factor():
    rules = [_rule("weight", {"factor": 2.5})]
    result = apply_rules(_drafts("inhalt"), rules, RuleContext())
    assert result[0].weight == 2.5


def test_match_by_filename():
    rules = [_rule("weight", {"factor": 3.0}, match={"filename_pattern": r"\.pdf$"})]
    pdf = apply_rules(_drafts("x"), rules, RuleContext(filename="a.pdf"))
    txt = apply_rules(_drafts("x"), rules, RuleContext(filename="a.txt"))
    assert pdf[0].weight == 3.0
    assert txt[0].weight == 1.0


def test_match_by_collection():
    rules = [_rule("filter", {"pattern": ".", "mode": "exclude"}, match={"collection": "docs"})]
    other = apply_rules(_drafts("bleibt"), rules, RuleContext(collection="andere"))
    docs = apply_rules(_drafts("weg"), rules, RuleContext(collection="docs"))
    assert len(other) == 1
    assert len(docs) == 0


def test_rules_apply_in_order():
    rules = [
        _rule("enrich", {"prefix": "wichtig "}, name="a"),
        _rule("filter", {"pattern": "wichtig", "mode": "include"}, name="b"),
    ]
    for index, rule in enumerate(rules):
        rule.order_index = index
    result = apply_rules(_drafts("inhalt"), rules, RuleContext())
    assert len(result) == 1


def test_invalid_regex_is_skipped():
    rules = [_rule("filter", {"pattern": "([", "mode": "exclude"})]
    result = apply_rules(_drafts("inhalt"), rules, RuleContext())
    assert len(result) == 1


def test_unknown_action_is_skipped():
    result = apply_rules(_drafts("inhalt"), [_rule("does_not_exist", {})], RuleContext())
    assert [c.content for c in result] == ["inhalt"]


def test_custom_registered_action():
    def _uppercase(chunks: list[ChunkDraft], params: dict) -> list[ChunkDraft]:
        for chunk in chunks:
            chunk.content = chunk.content.upper()
        return chunks

    register_rule_action("uppercase_test", _uppercase)
    result = apply_rules(_drafts("hallo"), [_rule("uppercase_test", {})], RuleContext())
    assert result[0].content == "HALLO"
