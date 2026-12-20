"""Separate database roles against a real PostgreSQL (Core ADR-045).

**Guard** for `scripts/db/rollen.sql` in the suite root — the one file that runs on a new
installation (`scripts/db/init-rollen.sh`), on switching over (`scripts/db-rollen-umstellen.sh`)
and after every restore (`scripts/restore.sh`). Each role here tries what it
may not do (rule: “Every new role names its guard"). It lives in the Core because
only
this CI job has a Postgres service; the path filter in `.github/workflows/ci.yml` also starts it
on a change only to `scripts/db/`.

**How to run**, like `test_note_search_postgres.py`:

    TEST_POSTGRES_URL=postgresql+asyncpg://user:pass@host:5499/irgendeine_db \\
        uv run python -m pytest tests/test_db_rollen_postgres.py

The module creates a database of its own and removes it along with the roles. **Roles are objects of
the
whole server** — so it aborts if one of the roles already exists (a switched-over instance
would otherwise get new passwords). Never point it at a production database.
"""

import os
import uuid
from pathlib import Path

import pytest

POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL", "")

if os.environ.get("CI") and not POSTGRES_URL:
    raise RuntimeError(
        "TEST_POSTGRES_URL fehlt in der CI — der Postgres-Dienst im Workflow ist Pflicht "
        "(.github/workflows/ci.yml, Job 'core-backend'). Ein stilles Überspringen wäre ein "
        "grüner Lauf ohne Prüfung."
    )

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL, reason="TEST_POSTGRES_URL nicht gesetzt — echtes PostgreSQL nötig"
)

ROLLEN_SQL = Path(__file__).resolve().parents[3] / "scripts" / "db" / "rollen.sql"
ROLLEN = ["app_owner", "core_owner", "app_rt", "core_rt", "app_reader", "morfira_backup"]
# Without login: owns the monitoring functions (Apps ADR 0239).
NEBENROLLEN = ["morfira_monitor"]
# Roles per app (Apps ADR 0216) — the functions for them are in Apps migration 172.
MIG_172 = (
    Path(__file__).resolve().parents[3]
    / "morfira-apps"
    / "db"
    / "migrations"
    / "172_app_rollen_und_freigaben.sql"
)
# Saved queries as views (Apps ADR 0219) — the table for them from migration 173.
MIG_173 = MIG_172.with_name("173_gespeicherte_abfragen.sql")
# Views of other schemas that depend on an app schema (Apps ADR 0224) — function from mig. 178.
MIG_178 = MIG_172.with_name("178_fremde_abhaengige_views.sql")
APP_ROLLEN = ["probe_app__lesen", "probe_app__schreiben", "probe_b__lesen", "probe_b__schreiben"]
PASSWORT = "rollen-probe-" + uuid.uuid4().hex[:12]


def _dsn(database: str | None = None, user: str | None = None) -> str:
    """asyncpg DSN from the SQLAlchemy URL, optionally with another database or role."""
    from urllib.parse import urlsplit, urlunsplit

    parts = urlsplit(POSTGRES_URL.replace("postgresql+asyncpg://", "postgresql://"))
    netloc = parts.netloc
    if user is not None:
        host = netloc.rsplit("@", 1)[1]
        netloc = f"{user}:{PASSWORT}@{host}"
    path = f"/{database}" if database is not None else parts.path
    return urlunsplit((parts.scheme, netloc, path, "", ""))


@pytest.fixture()
async def probe_db():
    import asyncpg

    name = "rollen_probe_" + uuid.uuid4().hex[:8]
    admin = await asyncpg.connect(_dsn())
    try:
        vorhanden = await admin.fetch(
            "SELECT rolname FROM pg_roles WHERE rolname = ANY($1)",
            ROLLEN + APP_ROLLEN + NEBENROLLEN,
        )
        if vorhanden:
            pytest.fail(
                "Rollen existieren schon auf diesem Server: "
                + ", ".join(r["rolname"] for r in vorhanden)
                + " — dieser Test gehört an einen Wegwerf-Server."
            )
        await admin.execute(f'CREATE DATABASE "{name}"')
    finally:
        await admin.close()

    db = await asyncpg.connect(_dsn(name))
    try:
        # An existing state like before the separation: everything belongs to the superuser, one
        # table in public.
        await db.execute(
            """
            CREATE SCHEMA app; CREATE SCHEMA core;
            CREATE TABLE app.application (id serial PRIMARY KEY, slug text, db_schema text);
            INSERT INTO app.application (slug, db_schema) VALUES ('probe', 'probe_app');
            CREATE SCHEMA probe_app;
            CREATE TABLE probe_app.auftraege (id serial PRIMARY KEY, betrag numeric);
            CREATE TABLE app.application_secret (id serial PRIMARY KEY, ciphertext text);
            INSERT INTO app.application_secret (ciphertext) VALUES ('chiffrat');
            CREATE TABLE app.user_session (id text PRIMARY KEY);
            CREATE TABLE public.app_template (id serial PRIMARY KEY, name text);
            CREATE TABLE core.settings (key text PRIMARY KEY, value text);
            INSERT INTO core.settings VALUES ('k', 'v');
            CREATE FUNCTION app.zaehle() RETURNS int LANGUAGE sql AS 'SELECT 1';
            INSERT INTO app.application (slug, db_schema) VALUES ('b', 'probe_b');
            CREATE SCHEMA probe_b;
            CREATE TABLE probe_b.kunden (id serial PRIMARY KEY, name text);
            INSERT INTO probe_b.kunden (name) VALUES ('Meier');
            """
        )
        # Apps migration 172 (roles per app) before rollen.sql — it then reassigns the functions to
        # the
        # owner role, as the real migration would do as app_owner.
        await db.execute(MIG_172.read_text(encoding="utf-8"))
        sql = ROLLEN_SQL.read_text(encoding="utf-8")
        await db.execute("BEGIN;\n" + sql + "\nCOMMIT;")
        for rolle in ROLLEN:
            await db.execute(f"ALTER ROLE {rolle} PASSWORD '{PASSWORT}'")
        # Idempotent: a second run (restore, repeated switch-over) must not fail.
        await db.execute("BEGIN;\n" + sql + "\nCOMMIT;")
    finally:
        await db.close()

    yield name

    admin = await asyncpg.connect(_dsn())
    try:
        await admin.execute(
            "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1", name
        )
        await admin.execute(f'DROP DATABASE IF EXISTS "{name}"')
        for rolle in APP_ROLLEN + ROLLEN + NEBENROLLEN:
            await admin.execute(f"DROP ROLE IF EXISTS {rolle}")
    finally:
        await admin.close()


async def _als(db: str, rolle: str, sql: str):
    import asyncpg

    conn = await asyncpg.connect(_dsn(db, user=rolle))
    try:
        return await conn.fetch(sql)
    finally:
        await conn.close()


async def _verboten(db: str, rolle: str, sql: str) -> None:
    import asyncpg

    with pytest.raises(asyncpg.exceptions.InsufficientPrivilegeError):
        await _als(db, rolle, sql)


async def test_eigentuemer_je_schema(probe_db):
    rows = await _als(
        probe_db,
        "app_owner",
        """SELECT n.nspname, pg_get_userbyid(c.relowner) AS owner
             FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname IN ('app', 'core') AND c.relkind = 'r'""",
    )
    erwartet = {"app": "app_owner", "core": "core_owner"}
    assert rows and all(r["owner"] == erwartet[r["nspname"]] for r in rows)


async def test_app_template_zieht_nach_app(probe_db):
    # Spike A3: the one Apps table in public — the runtime role would get no rights there.
    assert await _als(probe_db, "app_rt", "SELECT count(*) FROM app.app_template")
    rows = await _als(probe_db, "app_rt", "SELECT to_regclass('public.app_template') AS t")
    assert rows[0]["t"] is None


async def test_laufzeitrolle_app(probe_db):
    assert await _als(probe_db, "app_rt", "SELECT slug FROM application")  # Suchpfad app
    await _als(probe_db, "app_rt", "INSERT INTO app.application (slug) VALUES ('rt') RETURNING id")
    await _als(probe_db, "app_rt", "SELECT app.zaehle()")
    await _verboten(probe_db, "app_rt", "SELECT * FROM core.settings")
    await _verboten(probe_db, "app_rt", "CREATE TABLE app.neu (a int)")
    await _verboten(probe_db, "app_rt", "DROP TABLE app.application")
    await _verboten(probe_db, "app_rt", "SELECT pg_read_file('/etc/hostname')")


async def test_leserolle(probe_db):
    assert await _als(probe_db, "app_reader", "SELECT count(*) FROM app.application")
    await _verboten(probe_db, "app_reader", "INSERT INTO app.application (slug) VALUES ('x')")
    await _verboten(probe_db, "app_reader", "SELECT * FROM app.application_secret")
    await _verboten(probe_db, "app_reader", "SELECT * FROM app.user_session")
    await _verboten(probe_db, "app_reader", "SELECT * FROM core.settings")
    await _verboten(probe_db, "app_reader", "SELECT pg_read_file('/etc/hostname')")
    await _verboten(probe_db, "app_reader", "SELECT pg_ls_dir('.')")
    await _verboten(probe_db, "app_reader", "SELECT set_config('role', 'app_rt', false)")
    await _verboten(probe_db, "app_reader", "COPY (SELECT 1) TO PROGRAM 'id'")


async def test_laufzeitrolle_core(probe_db):
    assert await _als(probe_db, "core_rt", "SELECT value FROM settings")  # Suchpfad core
    await _als(probe_db, "core_rt", "UPDATE core.settings SET value = 'w' WHERE key = 'k'")
    await _verboten(probe_db, "core_rt", "SELECT * FROM app.application")
    await _verboten(probe_db, "core_rt", "CREATE TABLE core.neu (a int)")


async def test_sicherung_liest_beide_und_schreibt_nichts(probe_db):
    assert await _als(probe_db, "morfira_backup", "SELECT count(*) FROM app.application_secret")
    assert await _als(probe_db, "morfira_backup", "SELECT count(*) FROM core.settings")
    await _verboten(probe_db, "morfira_backup", "DELETE FROM app.application")


async def test_neue_tabelle_einer_migration_bekommt_die_rechte(probe_db):
    # Default privileges: what the migration role creates later, the runtime may use immediately —
    # otherwise every new table would break the instance until someone runs rollen.sql again.
    await _als(
        probe_db, "app_owner", "CREATE TABLE app.aus_migration (id serial PRIMARY KEY, a int)"
    )
    await _als(probe_db, "app_rt", "INSERT INTO app.aus_migration (a) VALUES (1)")
    assert await _als(probe_db, "app_reader", "SELECT a FROM app.aus_migration")
    await _als(probe_db, "core_owner", "CREATE TABLE core.aus_migration (a int)")
    await _als(probe_db, "core_rt", "INSERT INTO core.aus_migration VALUES (1)")


async def test_kein_fremder_zugang_zur_datenbank(probe_db):
    import asyncpg

    admin = await asyncpg.connect(_dsn(probe_db))
    try:
        await admin.execute(f"CREATE ROLE rollen_probe_fremd LOGIN PASSWORD '{PASSWORT}'")
    finally:
        await admin.close()
    try:
        with pytest.raises(asyncpg.exceptions.InsufficientPrivilegeError):
            conn = await asyncpg.connect(_dsn(probe_db, user="rollen_probe_fremd"))
            await conn.close()
    finally:
        admin = await asyncpg.connect(_dsn())
        try:
            await admin.execute("DROP ROLE IF EXISTS rollen_probe_fremd")
        finally:
            await admin.close()


async def test_schema_je_app(probe_db):
    # Apps ADR 0210: an app's schema belongs to app_owner; runtime and reader have the same
    # rights as in `app`, Core none — also for objects that already existed before the switch-over.
    rows = await _als(
        probe_db,
        "app_owner",
        "SELECT pg_get_userbyid(nspowner) AS o FROM pg_namespace WHERE nspname = 'probe_app'",
    )
    assert rows[0]["o"] == "app_owner"
    await _als(probe_db, "app_rt", "INSERT INTO probe_app.auftraege (betrag) VALUES (1)")
    assert await _als(probe_db, "app_reader", "SELECT count(*) FROM probe_app.auftraege")
    await _verboten(probe_db, "app_rt", "CREATE TABLE probe_app.neu (a int)")
    await _verboten(probe_db, "core_rt", "SELECT 1 FROM probe_app.auftraege")
    # What app_owner creates there later (phase 3: collection = table), the runtime may use
    # immediately.
    await _als(probe_db, "app_owner", "CREATE TABLE probe_app.spaeter (a int)")
    await _als(probe_db, "app_rt", "INSERT INTO probe_app.spaeter VALUES (1)")


async def test_collection_tabelle_mit_protokoll_trigger(probe_db):
    # Apps ADR 0211/0213: the collection table belongs to app_owner, a SECURITY DEFINER trigger
    # (owner app_owner) writes the history — triggered by the runtime role, the author
    # travels via set_config in the same statement. Only the owner may change the structure.
    for ddl in (
        "CREATE TABLE app.historie_probe (record_key text, changed_by text)",
        """
        CREATE FUNCTION app.protokoll_probe() RETURNS trigger LANGUAGE plpgsql
          SECURITY DEFINER SET search_path = pg_catalog, public AS $$
        BEGIN
          INSERT INTO app.historie_probe
          VALUES (NEW.record_key, nullif(current_setting('morfira.user', true), ''));
          RETURN NULL;
        END $$
        """,
        "CREATE TABLE probe_app.filme (record_key text PRIMARY KEY, titel text NOT NULL)",
        """
        CREATE TRIGGER morfira_protokoll AFTER INSERT ON probe_app.filme
          FOR EACH ROW EXECUTE FUNCTION app.protokoll_probe()
        """,
    ):
        await _als(probe_db, "app_owner", ddl)
    await _als(
        probe_db,
        "app_rt",
        """
        INSERT INTO probe_app.filme (record_key, titel)
        SELECT '1', 'Metropolis' FROM (SELECT set_config('morfira.user', 'erika', true)) AS _autor
        """,
    )
    rows = await _als(
        probe_db, "app_owner", "SELECT record_key, changed_by FROM app.historie_probe"
    )
    assert [(r["record_key"], r["changed_by"]) for r in rows] == [("1", "erika")]
    # Transaction-local: the next statement of the same role carries no author anymore.
    rows = await _als(probe_db, "app_rt", "SELECT current_setting('morfira.user', true) AS u")
    assert rows[0]["u"] in (None, "")
    await _verboten(probe_db, "app_rt", "ALTER TABLE probe_app.filme ADD COLUMN neu text")
    await _verboten(probe_db, "app_rt", "DROP TABLE probe_app.filme")
    await _verboten(probe_db, "app_reader", "INSERT INTO probe_app.filme VALUES ('2', 'x')")
    await _verboten(probe_db, "core_rt", "SELECT 1 FROM probe_app.filme")


async def test_rollen_je_app(probe_db):
    """Apps ADR 0216/0217: each app reads only its schema; a grant opens, a revocation closes."""
    import asyncpg

    pw = PASSWORT
    await _als(
        probe_db,
        "app_owner",
        f"SELECT app.app_rollen_anlegen('probe_app', '{pw}', '{pw}'),"
        f" app.app_rollen_anlegen('probe_b', '{pw}', '{pw}')",
    )
    # Own schema, unqualified via the role's search path.
    assert await _als(probe_db, "probe_app__lesen", "SELECT count(*) FROM auftraege")
    await _als(probe_db, "probe_app__schreiben", "INSERT INTO auftraege (betrag) VALUES (1)")
    await _verboten(probe_db, "probe_app__lesen", "INSERT INTO auftraege (betrag) VALUES (1)")
    await _verboten(probe_db, "probe_app__schreiben", "CREATE TABLE probe_app.neu (a int)")
    # Fremdes App-Schema, Plattform, Core — verboten.
    await _verboten(probe_db, "probe_app__lesen", "SELECT * FROM probe_b.kunden")
    await _verboten(probe_db, "probe_app__schreiben", "DELETE FROM probe_b.kunden")
    await _verboten(probe_db, "probe_app__lesen", "SELECT * FROM app.application")
    await _verboten(probe_db, "probe_app__lesen", "SELECT * FROM core.settings")
    # No role switch — neither into the foreign app nor into the platform.
    await _verboten(
        probe_db, "probe_app__lesen", "SELECT set_config('role', 'probe_b__lesen', false)"
    )
    await _verboten(probe_db, "probe_app__lesen", "SELECT set_config('role', 'app_rt', false)")
    await _verboten(probe_db, "probe_app__schreiben", "SET ROLE app_owner")
    await _verboten(probe_db, "app_rt", "SELECT app.app_rollen_anlegen('probe_b', 'x', 'y')")
    # What CREATEROLE does **not** give app_owner (PostgreSQL 16): superuser, predefined roles,
    # foreign roles — the reason for the route in ADR 0216.
    await _verboten(probe_db, "app_owner", "CREATE ROLE probe_boese SUPERUSER")
    await _verboten(probe_db, "app_owner", "GRANT pg_read_server_files TO probe_app__lesen")
    await _verboten(probe_db, "app_owner", "GRANT pg_execute_server_program TO app_owner")
    await _verboten(probe_db, "app_owner", "ALTER ROLE app_rt PASSWORD 'x'")
    await _verboten(probe_db, "app_owner", "DROP ROLE core_rt")
    await _verboten(probe_db, "app_owner", "GRANT app_rt TO probe_app__schreiben")

    # Grant “read": readable, but not writable.
    await _als(
        probe_db,
        "app_owner",
        "INSERT INTO app.application_schema_grant (app_id, ziel_schema, recht)"
        " SELECT id, 'probe_b', 'lesen' FROM app.application WHERE db_schema = 'probe_app'",
    )
    await _als(
        probe_db, "app_owner", "SELECT app.app_freigabe_anwenden('probe_app', 'probe_b', 'lesen')"
    )
    rows = await _als(probe_db, "probe_app__lesen", "SELECT name FROM probe_b.kunden")
    assert rows[0]["name"] == "Meier"
    await _verboten(probe_db, "probe_app__schreiben", "DELETE FROM probe_b.kunden")
    # Revocation: closed again.
    await _als(
        probe_db, "app_owner", "SELECT app.app_freigabe_anwenden('probe_app', 'probe_b', NULL)"
    )
    await _verboten(probe_db, "probe_app__lesen", "SELECT * FROM probe_b.kunden")

    # App weg → Rollen weg.
    await _als(probe_db, "app_owner", "SELECT app.app_rollen_entfernen('probe_b')")
    admin = await asyncpg.connect(_dsn(probe_db))
    try:
        n = await admin.fetchval(
            "SELECT count(*) FROM pg_roles"
            " WHERE rolname IN ('probe_b__lesen', 'probe_b__schreiben')"
        )
    finally:
        await admin.close()
    assert n == 0


async def test_gespeicherte_abfragen_als_views(probe_db):
    """Apps ADR 0219: A query is a view in the app schema — it reads as the caller, takes
    no write permissions along, and Postgres reports its dependencies instead of silently breaking
    them.
    The counterpart in the Apps code is `services/records/saved-queries.ts`."""
    import asyncpg

    pw = PASSWORT
    await _als(
        probe_db,
        "app_owner",
        f"SELECT app.app_rollen_anlegen('probe_app', '{pw}', '{pw}'),"
        f" app.app_rollen_anlegen('probe_b', '{pw}', '{pw}')",
    )
    # The migration role creates the metadata table (mig. 173); the runtime writes to it.
    mig = await asyncpg.connect(_dsn(probe_db, user="app_owner"))
    try:
        await mig.execute(MIG_173.read_text(encoding="utf-8"))
    finally:
        await mig.close()
    await _als(
        probe_db,
        "app_rt",
        "INSERT INTO app.application_saved_query (app_id, name, sql)"
        " SELECT id, 'grosse', 'SELECT 1' FROM app.application WHERE db_schema = 'probe_app'",
    )

    # 1) security_invoker: a view in A over a table in B without a grant stays closed to
    #    A__lesen. Counter-check without security_invoker: the view would read as its owner
    #    (app_owner) — a tunnel past the roles per app. The option closes exactly that.
    await _als(
        probe_db,
        "app_owner",
        "CREATE VIEW probe_app.fremde_kunden WITH (security_invoker = on)"
        " AS SELECT * FROM probe_b.kunden",
    )
    await _verboten(probe_db, "probe_app__lesen", "SELECT * FROM probe_app.fremde_kunden")
    await _als(
        probe_db,
        "app_owner",
        "CREATE VIEW probe_app.tunnel AS SELECT * FROM probe_b.kunden",
    )
    rows = await _als(probe_db, "probe_app__lesen", "SELECT name FROM probe_app.tunnel")
    # Counter-check: without security_invoker the view reads as its owner.
    assert rows[0]["name"] == "Meier"
    # With grant “read" the view reads — the same boundary as for the table itself.
    await _als(
        probe_db,
        "app_owner",
        "INSERT INTO app.application_schema_grant (app_id, ziel_schema, recht)"
        " SELECT id, 'probe_b', 'lesen' FROM app.application WHERE db_schema = 'probe_app'",
    )
    await _als(
        probe_db, "app_owner", "SELECT app.app_freigabe_anwenden('probe_app', 'probe_b', 'lesen')"
    )
    rows = await _als(probe_db, "probe_app__lesen", "SELECT name FROM probe_app.fremde_kunden")
    assert rows[0]["name"] == "Meier"

    # 2) Permissions: the default privileges give a view the same rights as a table, and a
    #    simple view is writable. The service revokes writing after creation.
    await _als(
        probe_db,
        "app_owner",
        "CREATE VIEW probe_app.grosse WITH (security_invoker = on)"
        " AS SELECT id, betrag FROM probe_app.auftraege WHERE betrag > 100",
    )
    await _als(
        probe_db, "probe_app__schreiben", "INSERT INTO probe_app.grosse (betrag) VALUES (500)"
    )
    await _als(
        probe_db,
        "app_owner",
        "REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON probe_app.grosse"
        " FROM probe_app__schreiben, app_rt",
    )
    await _verboten(
        probe_db, "probe_app__schreiben", "INSERT INTO probe_app.grosse (betrag) VALUES (500)"
    )
    await _verboten(probe_db, "probe_app__schreiben", "DELETE FROM probe_app.grosse")
    assert await _als(probe_db, "probe_app__lesen", "SELECT count(*) FROM probe_app.grosse")
    assert await _als(probe_db, "probe_app__schreiben", "SELECT count(*) FROM probe_app.grosse")

    # 3) Dependencies: dropping and retyping fail without CASCADE, renaming drags the view
    #    along — that is the basis for “report instead of silently dragging along".
    with pytest.raises(asyncpg.exceptions.DependentObjectsStillExistError):
        await _als(probe_db, "app_owner", "ALTER TABLE probe_app.auftraege DROP COLUMN betrag")
    with pytest.raises(asyncpg.exceptions.FeatureNotSupportedError):
        await _als(
            probe_db, "app_owner", "ALTER TABLE probe_app.auftraege ALTER COLUMN betrag TYPE text"
        )
    # Column-precise: pg_depend names the view for `betrag`, a new column hangs on nothing.
    await _als(probe_db, "app_owner", "ALTER TABLE probe_app.auftraege ADD COLUMN notiz text")
    abh = """
        SELECT DISTINCT v.relname FROM pg_depend d
          JOIN pg_rewrite r ON r.oid = d.objid JOIN pg_class v ON v.oid = r.ev_class
         WHERE d.classid = 'pg_rewrite'::regclass AND d.refobjid = 'probe_app.auftraege'::regclass
           AND v.oid <> d.refobjid AND d.refobjsubid IN (
                 SELECT attnum FROM pg_attribute
                  WHERE attrelid = 'probe_app.auftraege'::regclass AND attname = $1)
    """
    conn = await asyncpg.connect(_dsn(probe_db, user="app_owner"))
    try:
        assert [r["relname"] for r in await conn.fetch(abh, "betrag")] == ["grosse"]
        assert await conn.fetch(abh, "notiz") == []
        await conn.execute("ALTER TABLE probe_app.auftraege RENAME COLUMN betrag TO summe")
        sql = await conn.fetchval("SELECT pg_get_viewdef('probe_app.grosse'::regclass, true)")
    finally:
        await conn.close()
    assert "summe" in sql
    # The renamed view keeps reading — outward with its old column name.
    assert await _als(probe_db, "probe_app__lesen", "SELECT betrag FROM probe_app.grosse")


async def test_app_loeschen_fremde_views(probe_db):
    """Apps ADR 0224: If a query (view) of another app hangs on an app's tables through a grant,
    its `DROP SCHEMA … CASCADE` would silently take it along. `app.fremde_abhaengige_views`
    (mig. 178) names it beforehand — transitively, without the app's own views —, and a `DROP VIEW`
    over the whole list removes them in one go before the schema goes. The counterpart in the
    Apps code is `dropAppSchema` in `services/app-schema.ts`."""
    import asyncpg

    mig = await asyncpg.connect(_dsn(probe_db, user="app_owner"))
    try:
        await mig.execute(MIG_178.read_text(encoding="utf-8"))
        await mig.execute(
            """
            CREATE VIEW probe_app.eigene WITH (security_invoker = on)
              AS SELECT id FROM probe_app.auftraege;
            CREATE VIEW probe_b.grosse_auftraege WITH (security_invoker = on)
              AS SELECT id, betrag FROM probe_app.auftraege WHERE betrag > 100;
            CREATE VIEW probe_b.ueber_eigene WITH (security_invoker = on)
              AS SELECT id FROM probe_app.eigene;
            CREATE VIEW probe_b.zaehl WITH (security_invoker = on)
              AS SELECT count(*) AS n FROM probe_b.grosse_auftraege;
            CREATE VIEW probe_b.unabhaengig WITH (security_invoker = on)
              AS SELECT name FROM probe_b.kunden;
            """
        )
        fremde = await mig.fetch(
            "SELECT schema, name FROM app.fremde_abhaengige_views($1)", "probe_app"
        )
        assert [(r["schema"], r["name"]) for r in fremde] == [
            ("probe_b", "grosse_auftraege"),
            ("probe_b", "ueber_eigene"),
            ("probe_b", "zaehl"),  # transitive: query on a query
        ]
        # Conversely nothing from outside hangs on probe_b.
        assert await mig.fetch("SELECT * FROM app.fremde_abhaengige_views($1)", "probe_b") == []

        # Counter-check: without the explicit step, CASCADE silently takes the foreign views along.
        tx = mig.transaction()
        await tx.start()
        await mig.execute("DROP SCHEMA probe_app CASCADE")
        uebrig = await mig.fetch(
            "SELECT table_name FROM information_schema.views WHERE table_schema = 'probe_b'"
        )
        await tx.rollback()
        assert [r["table_name"] for r in uebrig] == ["unabhaengig"]

        # The service's route: all in one statement (order irrelevant), then the schema.
        liste = ", ".join(f'"{r["schema"]}"."{r["name"]}"' for r in fremde)
        async with mig.transaction():
            await mig.execute(f"DROP VIEW IF EXISTS {liste}")
            await mig.execute("DROP SCHEMA probe_app CASCADE")
        uebrig = await mig.fetch(
            "SELECT table_name FROM information_schema.views WHERE table_schema = 'probe_b'"
        )
        assert [r["table_name"] for r in uebrig] == ["unabhaengig"]
        assert await mig.fetchval("SELECT count(*) FROM probe_b.kunden") == 1
    finally:
        await mig.close()


async def test_ueberwachung_ohne_geheimnisse(probe_db):
    """Spike V6 (Apps ADR 0239): The runtime sees running queries only via `monitor.*` — without
    values, without password texts, only from this database — and cancels only platform queries."""
    import asyncio

    import asyncpg

    su = await asyncpg.connect(_dsn(probe_db))
    rt = await asyncpg.connect(_dsn(probe_db, user="app_rt"))
    try:
        su_pid = await su.fetchval("SELECT pg_backend_pid()")
        rt_pid = await rt.fetchval("SELECT pg_backend_pid()")
        laeufer = [
            asyncio.create_task(su.fetch("SELECT pg_sleep(3), 'Superuser-Literal geheim', 4711")),
            asyncio.create_task(rt.fetch("SELECT pg_sleep(3) /* ALTER ROLE x PASSWORD 'abc' */")),
        ]
        await asyncio.sleep(0.5)
        zeilen = await _als(probe_db, "app_rt", "SELECT * FROM monitor.aktivitaet()")
        texte = " ".join(r["abfrage"] or "" for r in zeilen)
        assert "geheim" not in texte and "4711" not in texte and "abc" not in texte
        assert any(r["pid"] == su_pid and "'…'" in r["abfrage"] for r in zeilen)
        assert any(r["pid"] == rt_pid and r["abfrage"] == "[verborgen]" for r in zeilen)
        abbrechbar = {r["pid"]: r["abbrechbar"] for r in zeilen}
        assert abbrechbar[su_pid] is False and abbrechbar[rt_pid] is True
        # Without the functions the runtime does not see foreign text, and may cancel nothing.
        roh = await _als(
            probe_db, "app_rt", f"SELECT query FROM pg_stat_activity WHERE pid = {su_pid}"
        )
        assert roh[0]["query"] == "<insufficient privilege>"
        await _verboten(probe_db, "app_rt", f"SELECT pg_cancel_backend({su_pid})")
        await _verboten(probe_db, "app_rt", "SET ROLE morfira_monitor")
        for rolle in ("app_reader", "core_rt"):
            await _verboten(probe_db, rolle, "SELECT * FROM monitor.aktivitaet()")
        nein = await _als(probe_db, "app_rt", f"SELECT monitor.abbrechen({su_pid}) AS ok")
        assert nein[0]["ok"] is False
        assert (await _als(probe_db, "app_rt", f"SELECT monitor.abbrechen({rt_pid}) AS ok"))[0][
            "ok"
        ]
        ergebnisse = await asyncio.gather(*laeufer, return_exceptions=True)
        assert isinstance(ergebnisse[1], asyncpg.exceptions.QueryCanceledError)
        assert not isinstance(ergebnisse[0], Exception)
    finally:
        await su.close()
        await rt.close()
