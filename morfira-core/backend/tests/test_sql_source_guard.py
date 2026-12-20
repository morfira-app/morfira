"""SQL data source: only **one** read query (audit S-18).

The leading word alone says nothing about the rest of the string. `SELECT 1; DELETE FROM t`
passes the check — and a driver that executes batches executes both. The second safeguard
is the READ-ONLY transaction in `discover`; it catches the data-modifying CTE that gets stuck on
neither the
leading word nor the semicolon."""

import pytest
from sql_source import _assert_read_only, _has_statement_separator


def test_a_single_read_query_passes():
    _assert_read_only("SELECT * FROM kunden")
    _assert_read_only("  -- Kommentar\n WITH x AS (SELECT 1) SELECT * FROM x")
    _assert_read_only("SELECT 1;")  # a trailing semicolon is not a second statement
    _assert_read_only("SELECT 1; -- fertig\n")


def test_anything_but_select_or_with_is_refused():
    with pytest.raises(ValueError, match="SELECT / WITH"):
        _assert_read_only("DELETE FROM kunden")


def test_the_batch_that_passes_the_first_word_check_is_refused():
    """**The finding.** Without this check the `DELETE` goes through."""
    for query in (
        "SELECT 1; DELETE FROM t",
        "SELECT 1;\nDROP TABLE t",
        "SELECT 1; /* x */ UPDATE t SET a=1",
    ):
        with pytest.raises(ValueError, match="single statement"):
            _assert_read_only(query)


def test_a_semicolon_inside_a_value_ends_nothing():
    """A guard that raises the alarm on legitimate queries gets switched off."""
    assert _has_statement_separator("SELECT * FROM t WHERE a = 'x;y'") is False
    assert _has_statement_separator('SELECT "spalte;mit" FROM t') is False
    assert _has_statement_separator("SELECT 'es''geht;weiter' FROM t") is False
    assert _has_statement_separator("SELECT 1 -- ; kein Ende\n") is False
    assert _has_statement_separator("SELECT 1 /* ; auch nicht */") is False
    assert _has_statement_separator("SELECT 'a;b'; DELETE FROM t") is True


def test_the_connection_is_pinned_to_reading_where_the_dialect_can():
    """The second safeguard. A data-modifying CTE gets stuck on neither the leading word nor the
    semicolon —
    only on the database itself. Where the dialect cannot do that (MSSQL, Oracle), it stays with the
    text check; that is named instead of silently passed over."""
    from sql_source import _READ_ONLY_STATEMENT

    assert _READ_ONLY_STATEMENT["postgresql"] == "SET TRANSACTION READ ONLY"
    assert _READ_ONLY_STATEMENT["sqlite"] == "PRAGMA query_only = ON"
    assert "mssql" not in _READ_ONLY_STATEMENT
