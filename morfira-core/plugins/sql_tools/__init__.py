"""First-party tools: read-only SQL query + table schema inspection.

Hard guard rails (pure, tested): single SELECT statement only, DML/DDL keyword blocklist, **every**
table reference against the allowlist, **every** function call against a function allowlist,
enforced row limit — and behind the text check the database itself: the query runs in a READ ONLY
transaction with a statement timeout where the dialect can (ADR-037). The database is configured per
assignment (tool config: database_url, allowed_tables, max_rows, allowed_functions,
statement_timeout_s) — never guessed."""

import re
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import inspect as sa_inspect
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from app.pluginkernel.contracts import (
    ToolCategory,
    ToolContext,
    ToolPlugin,
    ToolResult,
    ToolSpec,
)

DEFAULT_MAX_ROWS = 100
DEFAULT_STATEMENT_TIMEOUT_S = 15

# Statement words that have no business in a read query. Checked against **bare words only** (after
# tokenizing) — a value `'update'` in a string is data, not a keyword. `with` stays blocked: CTE
# names would be table references the allowlist cannot know, and fail-closed beats clever here.
_BLOCKED = frozenset(
    {
        "insert",
        "update",
        "delete",
        "drop",
        "alter",
        "create",
        "truncate",
        "grant",
        "revoke",
        "attach",
        "pragma",
        "exec",
        "execute",
        "merge",
        "replace",
        "vacuum",
        "copy",
        "call",
        "set",
        "with",
        "into",  # SELECT … INTO new_table / INTO OUTFILE
        "lock",  # LOCK IN SHARE MODE (MySQL)
        "share",  # FOR SHARE / FOR KEY SHARE — row locks block writers
    }
)

# Functions a reporting query needs, and nothing that reads beyond its arguments. The old guard
# checked only FROM/JOIN — but a function is a table reference in disguise: `query_to_xml('select …
# from secrets', …)`, `table_to_xml('secrets', …)`, `pg_read_file(…)`, `dblink(…)` read whatever
# their *string* argument names, and a string is invisible to any table check. So calls are
# allow-listed, not block-listed: an unknown function is refused (fail-closed). Operators extend the
# list per assignment via `allowed_functions`.
_SAFE_FUNCTIONS = frozenset(
    {
        # aggregates
        "count",
        "sum",
        "avg",
        "min",
        "max",
        "string_agg",
        "array_agg",
        "group_concat",
        "bool_and",
        "bool_or",
        "every",
        "stddev",
        "stddev_pop",
        "stddev_samp",
        "variance",
        "var_pop",
        "var_samp",
        "percentile_cont",
        "percentile_disc",
        "mode",
        "median",
        "corr",
        "covar_pop",
        "covar_samp",
        # window functions
        "row_number",
        "rank",
        "dense_rank",
        "percent_rank",
        "cume_dist",
        "ntile",
        "lag",
        "lead",
        "first_value",
        "last_value",
        "nth_value",
        # null handling / conditionals
        "coalesce",
        "nullif",
        "greatest",
        "least",
        "ifnull",
        "nvl",
        "iif",
        "if",
        # numbers
        "abs",
        "round",
        "floor",
        "ceil",
        "ceiling",
        "trunc",
        "mod",
        "power",
        "pow",
        "sqrt",
        "cbrt",
        "exp",
        "ln",
        "log",
        "log10",
        "sign",
        "div",
        "degrees",
        "radians",
        "pi",
        "width_bucket",
        # strings
        "lower",
        "upper",
        "length",
        "char_length",
        "character_length",
        "octet_length",
        "substr",
        "substring",
        "trim",
        "ltrim",
        "rtrim",
        "btrim",
        "concat",
        "concat_ws",
        "left",
        "right",
        "lpad",
        "rpad",
        "position",
        "strpos",
        "instr",
        "split_part",
        "initcap",
        "reverse",
        "repeat",
        "translate",
        "starts_with",
        "regexp_replace",
        # dates and times
        "now",
        "date_trunc",
        "date_part",
        "extract",
        "age",
        "to_char",
        "to_date",
        "to_timestamp",
        "to_number",
        "make_date",
        "date",
        "datetime",
        "strftime",
        "julianday",
        "date_add",
        "date_sub",
        "datediff",
        "year",
        "month",
        "day",
        # casts and type modifiers (`CAST(x AS numeric(10, 2))` reads like a call)
        "cast",
        "numeric",
        "decimal",
        "varchar",
        "char",
        "varying",
        "timestamp",
        "float",
        # JSON (reads the argument only)
        "json_extract",
        "json_agg",
        "jsonb_agg",
        "json_build_object",
        "jsonb_build_object",
    }
)

# Words that may stand before `(` without being a function call.
_NOT_A_CALL = frozenset(
    {
        "select",
        "from",
        "join",
        "where",
        "on",
        "using",
        "in",
        "exists",
        "any",
        "all",
        "some",
        "array",
        "row",
        "values",
        "over",
        "filter",
        "within",
        "group",
        "partition",
        "by",
        "as",
        "and",
        "or",
        "not",
        "is",
        "like",
        "ilike",
        "between",
        "distinct",
        "when",
        "then",
        "else",
        "case",
        "having",
        "lateral",
        "table",
        "apply",
        "limit",
        "offset",
        "union",
        "intersect",
        "except",
        "top",
        "sets",
        "rollup",
        "cube",
        "escape",
    }
)

# Words that end the alias region behind a table reference (`FROM t [AS] alias, …`). Anything not
# listed here counts as an alias — a missing clause word therefore makes the guard *stricter* (the
# next comma would open a table slot), never laxer.
_CLAUSE_WORDS = _NOT_A_CALL | frozenset(
    {
        "left",
        "right",
        "inner",
        "outer",
        "full",
        "cross",
        "natural",
        "order",
        "window",
        "fetch",
        "for",
        "tablesample",
        "returning",
        "qualify",
    }
)

# Keywords that open a table slot.
_TABLE_SLOT = frozenset({"from", "join", "table", "apply"})
# SQL-standard special forms whose argument syntax contains FROM (`EXTRACT(YEAR FROM ts)`).
_FROM_ARGUMENT_FUNCTIONS = frozenset({"extract", "substring", "trim", "overlay"})
_OPERATOR_CHARS = set("+-*/%<>=!|&~^:@?")
# Content allowed inside `[...]`: an MSSQL/SQLite identifier or a simple PostgreSQL subscript. No
# quotes, no parentheses — nothing that could hide a subquery from the guard.
_BRACKET_CONTENT = re.compile(r"[\w .:,+\-]*")
_NUMBER = re.compile(r"[0-9]+(?:\.[0-9]*)?(?:[eE][+-]?[0-9]+)?|\.[0-9]+(?:[eE][+-]?[0-9]+)?")
# ASCII only: a no-break space is whitespace to Python but part of an identifier to PostgreSQL.
_WHITESPACE = frozenset(" \t\n\r\f\v")
_DIGITS = frozenset("0123456789")


@dataclass(frozen=True)
class _Token:
    kind: str  # "word" | "quoted" | "string" | "number" | "punct"
    value: str  # word: lowercased · quoted: the name as written · punct: the character
    start: int
    end: int


def _tokenize(sql: str) -> tuple[list[_Token], list[tuple[int, int]]]:
    """Split into tokens; returns the tokens and the spans of `--` comments.

    Guarding SQL by text is only sound if the guard reads the text **the way the database
    does**. Where dialects disagree, the construct is refused instead of guessed: a guard that
    thinks a subquery is a string literal while the database runs it is the worst possible
    outcome. Hence rejected: backslashes in quoted text (an escape in MySQL, a plain character in
    PostgreSQL — the quote ends in different places), `$` (PostgreSQL dollar quoting), `#` (a
    comment in MySQL), block comments (nested in PostgreSQL/MSSQL, *executed* in MySQL as
    `/*! … */`) and `--` without a following space (a comment in PostgreSQL, a double minus in
    MySQL)."""
    tokens: list[_Token] = []
    comments: list[tuple[int, int]] = []
    index, length = 0, len(sql)
    while index < length:
        char = sql[index]
        nxt = sql[index + 1 : index + 2]
        if char in _WHITESPACE:
            index += 1
        elif char == "-" and nxt == "-":
            after = sql[index + 2 : index + 3]
            if after and after not in _WHITESPACE:
                raise ValueError("'--' must be followed by a space to count as a comment")
            end = sql.find("\n", index)
            end = length if end == -1 else end
            comments.append((index, end))
            index = end
        elif char == "/" and nxt == "*":
            raise ValueError("block comments are not allowed")
        elif char in "#$\\":
            raise ValueError(f"character {char!r} is not allowed")
        elif char in "'\"`":
            end = _quoted_end(sql, index, char)
            body = sql[index + 1 : end - 1].replace(char * 2, char)
            kind = "string" if char == "'" else "quoted"
            tokens.append(_Token(kind, body, index, end))
            index = end
        elif char == "[":
            end = sql.find("]", index)
            if end == -1 or not _BRACKET_CONTENT.fullmatch(sql[index + 1 : end]):
                raise ValueError("unsupported bracket expression")
            tokens.append(_Token("quoted", sql[index + 1 : end], index, end + 1))
            index = end + 1
        elif char in _DIGITS or (char == "." and nxt != "" and nxt in _DIGITS):
            match = _NUMBER.match(sql, index)
            assert match is not None  # a digit always matches
            tokens.append(_Token("number", match.group(0), index, match.end()))
            index = match.end()
        elif char.isalpha() or char == "_":
            end = index + 1
            while end < length and (sql[end].isalnum() or sql[end] == "_"):
                end += 1
            tokens.append(_Token("word", sql[index:end].lower(), index, end))
            index = end
        elif char in "(),.;" or char in _OPERATOR_CHARS:
            tokens.append(_Token("punct", char, index, index + 1))
            index += 1
        else:
            raise ValueError(f"unsupported character {char!r}")
    return tokens, comments


def _quoted_end(sql: str, start: int, quote: str) -> int:
    """Index behind the closing quote; a doubled quote is an escape. Fail-closed on doubt."""
    index = start + 1
    while index < len(sql):
        char = sql[index]
        if char == "\\":
            raise ValueError("backslashes in quoted text are not allowed")
        if char == quote:
            if sql[index + 1 : index + 2] == quote:
                index += 2
                continue
            return index + 1
        index += 1
    raise ValueError("unterminated quoted text")


def _is_punct(token: _Token | None, char: str) -> bool:
    return token is not None and token.kind == "punct" and token.value == char


@dataclass
class _Frame:
    """One parenthesis level. `slot`: None · "expect" (a table reference comes next) · "after" (a
    table reference was read; alias, comma or the next clause follows)."""

    slot: str | None = None
    function: str | None = None
    saw_select: bool = False
    limits: list[_Token] = field(default_factory=list)


def _check_references(
    tokens: list[_Token], allowed_tables: set[tuple[str, ...]], allowed_functions: set[str]
) -> tuple[int, list[_Token]]:
    """Walk the tokens once and check **every** table reference and **every** function call.

    Returns the number of table references found and the numeric tokens behind top-level LIMITs.
    Raises ValueError on anything it cannot place — a construct the guard does not understand is
    refused, not waved through."""
    stack = [_Frame()]
    table_count = 0
    index = 0
    while index < len(tokens):
        token = tokens[index]
        frame = stack[-1]
        following = tokens[index + 1] if index + 1 < len(tokens) else None
        previous = tokens[index - 1] if index > 0 else None

        if _is_punct(token, "("):
            if frame.slot == "expect":  # derived table or parenthesized join
                frame.slot = "after"
                stack.append(_Frame(slot="expect"))
            else:
                stack.append(_Frame())
            index += 1
            continue
        if _is_punct(token, ")"):
            if len(stack) == 1:
                raise ValueError("unbalanced parentheses")
            stack.pop()
            index += 1
            continue
        if _is_punct(token, ",") and frame.slot == "after":
            frame.slot = "expect"
            index += 1
            continue

        if token.kind == "word" and token.value in _BLOCKED:
            raise ValueError(f"blocked keyword: {token.value}")
        if token.kind == "word" and token.value == "select":
            frame.saw_select = True
            frame.slot = None
            index += 1
            continue
        if token.kind == "word" and token.value in _TABLE_SLOT:
            if token.value == "from" and _is_argument_from(frame, tokens, index):
                index += 1
                continue
            frame.slot = "expect"
            index += 1
            continue

        if frame.slot == "expect":
            if token.kind == "word" and token.value in {"lateral", "only"}:
                index += 1
                continue
            if token.kind == "word" and token.value == "values":
                frame.slot = None
                index += 1
                continue
            name, index = _read_name(tokens, index)
            if index < len(tokens) and _is_punct(tokens[index], "("):
                raise ValueError(f"table functions are not allowed: {'.'.join(name)}")
            if name not in allowed_tables:
                raise ValueError(f"table(s) not in allowlist: ['{'.'.join(name)}']")
            table_count += 1
            frame.slot = "after"
            continue

        if frame.slot == "after":
            if token.kind == "word" and token.value == "as":
                index += 1
                continue
            is_alias = token.kind == "quoted" or (
                token.kind == "word" and token.value not in _CLAUSE_WORDS
            )
            if is_alias:  # an alias may carry a column list: `t AS x(a, b)`
                index += 1
                continue
            frame.slot = None  # the table list is over; the token is handled below

        if token.kind in ("word", "quoted") and _is_punct(following, "("):
            if token.kind == "word" and token.value in _NOT_A_CALL:
                index += 1
                continue
            if _is_punct(previous, "."):
                raise ValueError("schema-qualified function calls are not allowed")
            name = token.value
            if name not in allowed_functions:
                raise ValueError(f"function not allowed: {name}")
            stack.append(_Frame(function=name))
            index += 2  # the function name and its "("
            continue

        if token.kind == "word" and token.value == "limit" and len(stack) == 1:
            if following is None or following.kind != "number" or "." in following.value:
                raise ValueError("LIMIT must be followed by a whole number")
            frame.limits.append(following)
        index += 1

    if len(stack) != 1:
        raise ValueError("unbalanced parentheses")
    return table_count, stack[0].limits


def _is_argument_from(frame: _Frame, tokens: list[_Token], index: int) -> bool:
    """FROM that belongs to an expression, not to a table list: `EXTRACT(YEAR FROM ts)` and
    `a IS [NOT] DISTINCT FROM b`. Everything else is a table slot."""
    if frame.function in _FROM_ARGUMENT_FUNCTIONS and not frame.saw_select:
        return True
    before = [t.value for t in tokens[max(0, index - 2) : index] if t.kind == "word"]
    return len(before) == 2 and before[1] == "distinct" and before[0] in {"is", "not"}


def _read_name(tokens: list[_Token], index: int) -> tuple[tuple[str, ...], int]:
    """A (possibly schema-qualified) name: `t`, `s.t`, `"s"."T"`. Bare words compare lowercased
    (that is how PostgreSQL folds them); quoted names compare **as written** — `"Items"` is a
    different table than `items`, and folding it would let it pass as the allowed one."""
    parts: list[str] = []
    while True:
        token = tokens[index] if index < len(tokens) else None
        if token is None or token.kind not in ("word", "quoted"):
            raise ValueError("unsupported table reference")
        parts.append(token.value)
        index += 1
        if index + 1 < len(tokens) and _is_punct(tokens[index], "."):
            index += 1
            continue
        return tuple(parts), index


def validate_query(
    sql: str,
    allowed_tables: list[str],
    max_rows: int,
    allowed_functions: list[str] | None = None,
) -> str:
    """Validate and normalize a read-only query. Raises ValueError."""
    tokens, comments = _tokenize(sql)
    while tokens and _is_punct(tokens[-1], ";"):
        tokens.pop()
    if not tokens:
        raise ValueError("empty query")
    if any(_is_punct(token, ";") for token in tokens):
        raise ValueError("multiple statements are not allowed")
    if tokens[0].kind != "word" or tokens[0].value != "select":
        raise ValueError("only SELECT queries are allowed")
    if not allowed_tables:
        raise ValueError("no allowed_tables configured — query rejected")
    # Every reference is compared **whole**: `other_schema.items` is not `items`. The old guard
    # compared only the last part, so any schema prefix passed.
    allowed = {tuple(entry.lower().split(".")) for entry in allowed_tables}
    functions = set(_SAFE_FUNCTIONS) | {name.lower() for name in allowed_functions or []}
    table_count, limits = _check_references(tokens, allowed, functions)
    if table_count == 0:
        raise ValueError("could not determine queried tables")

    # Rebuild the statement from the source: comments blanked, trailing `;` dropped, top-level
    # LIMITs capped. The row cap in `_run_read_only` stays the actual bound (a LIMIT in a subquery
    # does not limit the result).
    cleaned = sql
    for start, end in reversed(comments):
        cleaned = cleaned[:start] + " " * (end - start) + cleaned[end:]
    for limit in sorted(limits, key=lambda t: t.start, reverse=True):
        if int(limit.value) > max_rows:
            cleaned = cleaned[: limit.start] + str(max_rows) + cleaned[limit.end :]
    cleaned = cleaned[: tokens[-1].end + (len(cleaned) - len(sql))].strip()
    if not limits:
        cleaned = f"{cleaned} LIMIT {max_rows}"
    return cleaned


# How a connection is pinned to reading, and how long one statement may run. Same doubling as
# `plugins/sql_source` (Audit S-18): the text check decides what *looks* like a read, the database
# decides what *is* one — a write function like `nextval()` or `lo_import()` in a SELECT list, or
# anything the text guard misjudges, fails at the database. (Plugins do not import one another, so
# the table exists twice; keep both in step.)
_READ_ONLY_STATEMENT = {
    "postgresql": "SET TRANSACTION READ ONLY",
    "mysql": "SET TRANSACTION READ ONLY",
    "mariadb": "SET TRANSACTION READ ONLY",
    "sqlite": "PRAGMA query_only = ON",
}
_TIMEOUT_STATEMENT = {
    "postgresql": "SET LOCAL statement_timeout = {ms}",
    "mysql": "SET SESSION max_execution_time = {ms}",
    "mariadb": "SET SESSION max_statement_time = {s}",
}


async def _enforce_read_only(conn: Any, dialect: str, timeout_s: int) -> None:
    """Pin the connection to reading and limit the runtime where the dialect can.

    **Honest limit:** MSSQL and Oracle have no read-only switch at connection level,
    SQLite no per-statement runtime limit. There it stays with the text check (and the advice to
    store a read-only login) or with the row cap. That is named, not
    passed over."""
    statement = _READ_ONLY_STATEMENT.get(dialect)
    if statement:
        await conn.execute(text(statement))
    timeout = _TIMEOUT_STATEMENT.get(dialect)
    if timeout:
        await conn.execute(text(timeout.format(ms=timeout_s * 1000, s=timeout_s)))


async def _run_read_only(
    database_url: str, sql: str, max_rows: int, timeout_s: int
) -> tuple[list[str], list[tuple]]:
    engine = create_async_engine(database_url)
    try:
        async with engine.connect() as connection:
            await _enforce_read_only(connection, engine.dialect.name, timeout_s)
            result = await connection.execute(text(sql))
            columns = list(result.keys())
            rows = [tuple(row) for row in result.fetchmany(max_rows)]
    finally:
        await engine.dispose()
    return columns, rows


def _config(ctx: ToolContext, args: dict[str, Any]) -> tuple[str, list[str], int]:
    database_url = ctx.tool_config.get("database_url")
    if not database_url:
        raise ValueError("tool config requires 'database_url'")
    allowed_tables = ctx.tool_config.get("allowed_tables") or []
    max_rows = int(ctx.tool_config.get("max_rows") or DEFAULT_MAX_ROWS)
    return database_url, allowed_tables, max_rows


def _format_rows(columns: list[str], rows: list[tuple]) -> str:
    if not rows:
        return "No rows found."
    lines = [" | ".join(columns)]
    for row in rows:
        lines.append(" | ".join("" if v is None else str(v)[:100] for v in row))
    return "\n".join(lines)


class SqlQueryTool(ToolPlugin):
    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="sql_query",
            description="Run a read-only SQL SELECT against the configured database.",
            parameters_schema={
                "type": "object",
                "properties": {"sql": {"type": "string", "description": "SELECT statement"}},
                "required": ["sql"],
            },
            category=ToolCategory.READ,
        )

    async def run(self, args: dict[str, Any], ctx: ToolContext) -> ToolResult:
        try:
            database_url, allowed_tables, max_rows = _config(ctx, args)
            functions = ctx.tool_config.get("allowed_functions") or []
            sql = validate_query(str(args.get("sql") or ""), allowed_tables, max_rows, functions)
        except ValueError as exc:
            return ToolResult(error=True, content=f"Query rejected: {exc}")
        timeout_s = max(
            1, int(ctx.tool_config.get("statement_timeout_s") or DEFAULT_STATEMENT_TIMEOUT_S)
        )
        try:
            columns, rows = await _run_read_only(database_url, sql, max_rows, timeout_s)
        except Exception as exc:
            return ToolResult(error=True, content=f"Query failed: {str(exc)[:200]}")
        return ToolResult(content=_format_rows(columns, rows), data={"row_count": len(rows)})


class TableSchemaTool(ToolPlugin):
    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="table_schema",
            description="Inspect columns of an allow-listed table.",
            parameters_schema={
                "type": "object",
                "properties": {"table": {"type": "string", "description": "Table name"}},
                "required": ["table"],
            },
            category=ToolCategory.READ,
        )

    async def run(self, args: dict[str, Any], ctx: ToolContext) -> ToolResult:
        try:
            database_url, allowed_tables, _ = _config(ctx, args)
        except ValueError as exc:
            return ToolResult(error=True, content=f"Rejected: {exc}")
        table = str(args.get("table") or "")
        if table.lower() not in {t.lower() for t in allowed_tables}:
            return ToolResult(error=True, content=f"Table '{table}' is not in the allowlist")
        engine = create_async_engine(database_url)
        try:
            async with engine.connect() as connection:
                columns = await connection.run_sync(
                    lambda conn: sa_inspect(conn).get_columns(table)
                )
        except Exception as exc:
            return ToolResult(error=True, content=f"Schema inspection failed: {str(exc)[:200]}")
        finally:
            await engine.dispose()
        lines = [f"{col['name']}: {col['type']}" for col in columns]
        return ToolResult(content=f"Tabelle {table}:\n" + "\n".join(lines))
