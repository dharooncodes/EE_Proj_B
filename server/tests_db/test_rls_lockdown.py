# Author:      Wajid Ali Saleem Chaudhry
# Description: S9 check — the browser's Supabase roles (anon, and
#              authenticated with a real player's claims) can do nothing
#              with our data directly: every table and view in public is
#              listed from the database itself, so a new one is checked
#              automatically. Row-level security must be on for every
#              table in the schemas Supabase's API exposes. Plus one
#              call through that REST API.

import json
import tomllib
from pathlib import Path

import httpx2
import psycopg
import pytest
from psycopg import sql
from psycopg.rows import dict_row

from tests_db.helpers import ADMIN_URL
from tests_db.test_api import SUPABASE_URL, local_anon_key, real_login_token

SEED_PLAYER = "11111111-1111-4111-8111-000000000003"
PERMISSION_DENIED = "42501"
BROWSER_ROLES = ("anon", "authenticated")
SUPABASE_CONFIG = (
    Path(__file__).resolve().parents[2] / "supabase" / "config.toml"
)


# Relations in public as (name, kind, first column); kind r/p = table
def _catalogue() -> list[tuple[str, str, str]]:
    with psycopg.connect(ADMIN_URL, row_factory=dict_row) as conn:
        rows = conn.execute(
            """
            select c.relname as name, c.relkind as kind,
                   (select a.attname from pg_attribute a
                     where a.attrelid = c.oid and a.attnum > 0
                       and not a.attisdropped
                     order by a.attnum limit 1) as first_column
              from pg_class c
              join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public'
               and c.relkind in ('r', 'p', 'v', 'm')
             order by c.relname
            """
        ).fetchall()
    return [(r["name"], r["kind"], r["first_column"]) for r in rows]


# Read once per run, and only when a test asks: importing or
# collecting this file never opens a database connection
@pytest.fixture(scope="module")
def relations() -> list[tuple[str, str, str]]:
    return _catalogue()


# Tables only (kind r/p)
@pytest.fixture(scope="module")
def tables(relations) -> list[tuple[str, str, str]]:
    return [rel for rel in relations if rel[1] in ("r", "p")]


# Views only (kind v/m)
@pytest.fixture(scope="module")
def views(relations) -> list[tuple[str, str, str]]:
    return [rel for rel in relations if rel[1] in ("v", "m")]


# The four things a client might try on a table
def statements(name: str, first_column: str) -> dict[str, sql.Composed]:
    table = sql.Identifier(name)
    column = sql.Identifier(first_column)
    return {
        "select": sql.SQL("select * from {} limit 1").format(table),
        "insert": sql.SQL("insert into {} default values").format(table),
        "update": sql.SQL("update {} set {} = {}").format(
            table, column, column
        ),
        "delete": sql.SQL("delete from {}").format(table),
    }


# SQLSTATE of running statement as role, with a signed-in player's
# claims set as Supabase's API would; everything is rolled back
def error_as(role: str, statement) -> str | None:
    claims = json.dumps({"sub": SEED_PLAYER, "role": role})
    with (
        psycopg.connect(ADMIN_URL) as conn,
        conn.transaction(force_rollback=True),
    ):
        conn.execute(sql.SQL("set local role {}").format(sql.Identifier(role)))
        conn.execute(
            "select set_config('request.jwt.claims', %s, true)", [claims]
        )
        try:
            with conn.transaction():
                conn.execute(statement)
        except psycopg.Error as error:
            return error.sqlstate
    return None


# The catalogue really lists our tables and views
def test_catalogue_is_not_empty(relations):
    names = {name for name, _kind, _col in relations}
    assert {"users", "cases", "player_sessions", "player_stats"} <= names


# Tables without row-level security in the schemas Supabase's API
# exposes, as schema.table
def tables_without_rls(conn) -> list[str]:
    config = tomllib.loads(SUPABASE_CONFIG.read_text(encoding="utf-8"))
    rows = conn.execute(
        """
        select n.nspname || '.' || c.relname as name
          from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = any(%s)
           and c.relkind in ('r', 'p')
           and not c.relrowsecurity
         order by 1
        """,
        [config["api"]["schemas"]],
    ).fetchall()
    return [row["name"] for row in rows]


# Every table has row-level security on
def test_every_table_has_rls(tables):
    assert tables, "the catalogue found no tables"
    with psycopg.connect(ADMIN_URL, row_factory=dict_row) as conn:
        assert tables_without_rls(conn) == []


# A new table that forgets it is caught, by name
def test_a_table_without_rls_is_named():
    with (
        psycopg.connect(ADMIN_URL, row_factory=dict_row) as conn,
        conn.transaction(force_rollback=True),
    ):
        conn.execute("create table public.rls_probe (id int)")
        conn.execute("alter table public.rls_probe disable row level security")
        assert tables_without_rls(conn) == ["public.rls_probe"]


# No table can be read or changed with the public key; every table is
# tried and all that let the statement through are reported together
@pytest.mark.parametrize("role", BROWSER_ROLES)
@pytest.mark.parametrize("verb", ["select", "insert", "update", "delete"])
def test_tables_are_closed_to_the_browser(tables, role, verb):
    assert tables, "the catalogue found no tables"
    open_ = {}
    for name, _kind, first_column in tables:
        code = error_as(role, statements(name, first_column)[verb])
        if code != PERMISSION_DENIED:
            open_[name] = code
    assert open_ == {}


# Views can only be read (writes fail in the rewriter, before any
# privilege check), so reading is what must be denied
@pytest.mark.parametrize("role", BROWSER_ROLES)
def test_views_are_closed_to_the_browser(views, role):
    assert views, "the catalogue found no views"
    open_ = {}
    for name, _kind, first_column in views:
        code = error_as(role, statements(name, first_column)["select"])
        if code != PERMISSION_DENIED:
            open_[name] = code
    assert open_ == {}


# No function in public is callable by the browser's roles
def test_public_functions_are_not_callable():
    with psycopg.connect(ADMIN_URL, row_factory=dict_row) as conn:
        callable_ = conn.execute(
            """
            select r.rolname, p.proname
              from pg_proc p
              join pg_namespace n on n.oid = p.pronamespace
             cross join pg_roles r
             where n.nspname = 'public'
               and r.rolname in ('anon', 'authenticated')
               and has_function_privilege(r.oid, p.oid, 'execute')
            """
        ).fetchall()
    assert callable_ == []


# Through Supabase's own REST API with a token it issued to a player:
# every table and view answers "permission denied", never data
def test_rest_api_returns_no_data_to_a_signed_in_player(relations):
    token = real_login_token()
    headers = {"apikey": local_anon_key(), "Authorization": f"Bearer {token}"}
    for name, _kind, _col in relations:
        res = httpx2.get(
            f"{SUPABASE_URL}/rest/v1/{name}?select=*&limit=1",
            headers=headers,
            timeout=30,
        )
        assert res.status_code in (401, 403), (name, res.status_code)
        assert res.json().get("code") == PERMISSION_DENIED, name
