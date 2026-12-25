# Author:      Wajid Ali Saleem Chaudhry
# Description: Database tests against the local Supabase stack — seed
#              data, API role limits (S18), integrity and the
#              player_stats view. RLS lockout (S9) is in
#              test_rls_lockdown.py, which finds every table itself.

import psycopg
import pytest
from psycopg import sql

from tests_db.helpers import error_code

# --- Seed IDs (supabase/seed.sql) ---

ADMIN_ID = "11111111-1111-4111-8111-000000000001"
AUTHOR_ID = "11111111-1111-4111-8111-000000000002"
PLAYER_ID = "11111111-1111-4111-8111-000000000003"
PUBLIC_CASE_ID = "22222222-2222-4222-8222-000000000001"
ORG_CASE_ID = "22222222-2222-4222-8222-000000000002"
ECG_ACTION_ID = "33333333-3333-4333-8333-000000000003"
HINT_ACTION_ID = "33333333-3333-4333-8333-000000000006"
ORG_CASE_ACTION_ID = "33333333-3333-4333-8333-000000000011"
INTERNAL_ORG_ID = "00000000-0000-4000-8000-000000000001"
NORTHFIELD_ORG_ID = "00000000-0000-4000-8000-000000000002"

# Postgres error codes the tests assert on
PERMISSION_DENIED = "42501"
UNIQUE_VIOLATION = "23505"
CHECK_VIOLATION = "23514"
FOREIGN_KEY_VIOLATION = "23503"
NOT_NULL_VIOLATION = "23502"

# --- Helpers ---


# Insert a session for the seed player; returns its id. Defaults to a
# fresh first attempt on the public (medium, 1000-point) case.
def insert_session(conn, **fields):
    row = {
        "user_id": PLAYER_ID,
        "case_id": PUBLIC_CASE_ID,
        "moves_remaining": 10,
        "starting_points": 1000,
        "points_remaining": 1000,
    } | fields
    query = sql.SQL(
        "insert into player_sessions ({}) values ({}) returning id"
    ).format(
        sql.SQL(", ").join(map(sql.Identifier, row)),
        sql.SQL(", ").join(map(sql.Placeholder, row)),
    )
    return conn.execute(query, row).fetchone()["id"]


# SQLSTATE that inserting this session fails with
def insert_session_error(conn, **fields):
    try:
        with conn.transaction():
            insert_session(conn, **fields)
    except psycopg.Error as error:
        return error.sqlstate
    raise AssertionError("Expected the session insert to fail")


# Id of a hypothesis category by slug
def category_id(conn, slug):
    return conn.execute(
        "select id from hypothesis_categories where slug = %s", [slug]
    ).fetchone()["id"]


# Insert an ended attempt, plus its submission unless it failed.
# submission = (is_correct, score) or None for a failed attempt.
def end_attempt(conn, answer, submission=None, **fields):
    status = "submitted" if submission else "failed"
    session_id = insert_session(conn, status=status, **fields)
    if submission:
        is_correct, score = submission
        conn.execute(
            """
            insert into submissions (
              session_id, hypothesis_category_id, confidence_level,
              is_correct, score_delta, submitted_at
            ) values (%s, %s, 'unsure', %s, %s, %s)
            """,
            [session_id, answer, is_correct, score, fields["completed_at"]],
        )
    return session_id


# --- Seed data ---


# The seed matches BUILD_PLAN §8 Phase 1
def test_seed_has_planned_orgs_accounts_and_cases(admin):
    counts = admin.execute(
        """
        select
          (select count(*) from organizations)::int as orgs,
          (select count(*) from users)::int as users,
          (select count(*) from users where role = 'player'
             and organization_id is null)::int as players_without_org,
          (select count(*) from cases where status = 'published'
             and visibility = 'public')::int as public_cases,
          (select count(*) from cases where status = 'published'
             and visibility = 'org')::int as org_cases
        """
    ).fetchone()
    assert counts == {
        "orgs": 3,
        "users": 6,
        "players_without_org": 1,
        "public_cases": 1,
        "org_cases": 1,
    }


# The discipline grid's 40 entries, with each seed case in one
def test_seed_disciplines(admin):
    grid = admin.execute(
        """
        select (select name from disciplines where position = 1) as first,
               (select count(*)::int from disciplines) as total
        """
    ).fetchone()
    assert grid == {"first": "Internal Medicine", "total": 40}
    rows = admin.execute(
        """
        select c.id::text, d.slug from cases c
          join disciplines d on d.id = c.discipline_id
        """
    ).fetchall()
    assert {row["id"]: row["slug"] for row in rows} == {
        PUBLIC_CASE_ID: "internal-medicine",
        ORG_CASE_ID: "geriatrics",
    }


# --- S18: the API role has only what it needs ---


# The API can read case content
def test_api_reads_cases(api):
    count = api.execute("select count(*)::int as n from cases").fetchone()
    assert count["n"] == 2


# ...but not Supabase's auth schema (password hashes)
def test_api_cannot_read_auth_schema(api):
    assert error_code(api, "select * from auth.users") == PERMISSION_DENIED


# Disciplines are read-only for the API until authoring needs more
@pytest.mark.parametrize(
    "statement",
    [
        "insert into disciplines (slug, name, position) values ('x', 'X', 99)",
        "update disciplines set name = name",
        "delete from disciplines",
    ],
)
def test_disciplines_read_only(api, statement):
    assert error_code(api, statement) == PERMISSION_DENIED


# Append-only tables cannot be edited or emptied by the API
@pytest.mark.parametrize(
    "statement",
    [
        "update session_actions set spent_at = now()",
        "delete from session_actions",
        "update session_questions set id = id",
        "delete from session_questions",
        "update case_status_changes set id = id",
        "delete from case_status_changes",
        "update role_changes set id = id",
        "delete from role_changes",
        "update submissions set score_delta = 99",
        "delete from submissions",
    ],
)
def test_append_only_tables(api, statement):
    assert error_code(api, statement) == PERMISSION_DENIED


# Columns the API never changes are locked at the grant level (H16)
@pytest.mark.parametrize(
    "statement",
    [
        "insert into hypothesis_categories (slug, name) values ('x', 'X')",
        "update hypothesis_categories set name = name",
        "delete from hypothesis_categories",
        "delete from player_sessions",
        "update player_sessions set is_practice = true",
        "update player_sessions set user_id = user_id",
        "update case_reports set reporter_id = reporter_id",
        "update case_reports set details = 'x'",
        "insert into cases (title, status) values ('x', 'published')",
        "update cases set id = id",
        "update cases set organization_id = organization_id",
        "update cases set created_by = created_by",
        "update cases set created_at = created_at",
        "update cases set updated_at = updated_at",
    ],
)
def test_api_cannot_rewrite_history(api, statement):
    assert error_code(api, statement) == PERMISSION_DENIED


# Deleting an action looks up its moves by index, not a table scan
def test_session_actions_indexed_by_action(api):
    rows = api.execute(
        "select indexdef from pg_indexes"
        " where schemaname = 'public' and tablename = 'session_actions'"
    ).fetchall()
    assert any(
        "(case_id, investigation_action_id)" in row["indexdef"] for row in rows
    )


# A database built from migrations alone has every answer category (C8)
def test_categories_come_from_migrations(api):
    rows = api.execute("select slug from hypothesis_categories").fetchall()
    assert {row["slug"] for row in rows} == {
        "adverse-drug-reaction",
        "drug-interaction",
        "cardiovascular",
        "endocrine",
        "infection",
        "iatrogenic-error",
        "neurological",
        "toxic-exposure",
    }


# --- Integrity rules enforced by the database ---


# Moves can never go negative
def test_rejects_negative_moves(api):
    assert insert_session_error(api, moves_remaining=-1) == CHECK_VIOLATION


# One in-progress attempt per player per case
def test_one_in_progress_attempt(api):
    insert_session(api)
    # A different attempt number, so only the in-progress rule fires
    assert insert_session_error(api, attempt=2) == UNIQUE_VIOLATION


# Each attempt number once per player per case
def test_attempt_number_once(api):
    ended = {"status": "failed", "completed_at": "2026-01-01"}
    insert_session(api, **ended)
    assert insert_session_error(api, **ended) == UNIQUE_VIOLATION


# Practice runs are numbered apart from scored attempts and may go
# past 3; scored attempts may not
def test_practice_numbering(api):
    ended = {"status": "failed", "completed_at": "2026-01-01"}
    insert_session(api, **ended)
    insert_session(api, is_practice=True, **ended)
    insert_session(api, is_practice=True, attempt=4, **ended)
    assert insert_session_error(api, attempt=4, **ended) == CHECK_VIOLATION
    assert (
        insert_session_error(api, is_practice=True, **ended) == UNIQUE_VIOLATION
    )


# A practice run can't score or be revealed
def test_practice_scores_zero(admin):
    answer = category_id(admin, "adverse-drug-reaction")
    ended = {"completed_at": "2026-01-01", "is_practice": True}
    end_attempt(admin, answer, (True, 0), **ended)
    with (
        pytest.raises(psycopg.errors.CheckViolation),
        admin.transaction(),
    ):
        end_attempt(admin, answer, (True, 50), attempt=2, **ended)
    revealed = ended | {"status": "failed", "revealed_at": "2026-01-02"}
    assert insert_session_error(admin, attempt=3, **revealed) == (
        CHECK_VIOLATION
    )


# Impossible session states are refused
@pytest.mark.parametrize(
    "fields",
    [
        {"attempt": 4},
        {"points_remaining": 1001},
        {"points_remaining": -1},
        {"status": "failed"},  # ended with no completion time
        {"revealed_at": "2026-01-01"},  # revealed mid-attempt
    ],
    ids=["4th-attempt", "over-pool", "negative-pool", "no-end", "early-reveal"],
)
def test_rejects_impossible_sessions(api, fields):
    assert insert_session_error(api, **fields) == CHECK_VIOLATION


# Hints are free; investigations cost 1-2 moves
@pytest.mark.parametrize(
    ("action_id", "cost"), [(HINT_ACTION_ID, 1), (ECG_ACTION_ID, 3)]
)
def test_action_costs(api, action_id, cost):
    code = error_code(
        api,
        "update investigation_actions set cost = %s where id = %s",
        [cost, action_id],
    )
    assert code == CHECK_VIOLATION


# Submitting or publishing needs the no-patient-information tick (C3)
@pytest.mark.parametrize(
    ("from_status", "to_status"),
    [("draft", "in_review"), ("in_review", "published")],
)
def test_status_change_needs_attestation(api, from_status, to_status):
    statement = (
        "insert into case_status_changes"
        " (case_id, from_status, to_status, changed_by)"
        " values (%s, %s, %s, %s)"
    )
    params = [ORG_CASE_ID, from_status, to_status, AUTHOR_ID]
    assert error_code(api, statement, params) == CHECK_VIOLATION


# Sending a case back to draft needs no attestation
def test_back_to_draft_needs_no_attestation(api):
    row = api.execute(
        "insert into case_status_changes"
        " (case_id, from_status, to_status, changed_by)"
        " values (%s, 'published', 'draft', %s) returning attested_no_phi",
        [ORG_CASE_ID, AUTHOR_ID],
    ).fetchone()
    assert row["attested_no_phi"] is False


# org_admin is a valid role for an org member
def test_org_admin_role(api):
    row = api.execute(
        "update users set role = 'org_admin' where id = %s returning role",
        [AUTHOR_ID],
    ).fetchone()
    assert row["role"] == "org_admin"


# One submission per attempt (S11)
def test_one_submission_per_attempt(api):
    session_id = insert_session(api)
    answer = category_id(api, "adverse-drug-reaction")
    insert = """
        insert into submissions (
          session_id, hypothesis_category_id, confidence_level,
          is_correct, score_delta
        ) values (%s, %s, 'certain', true, 3)
    """
    api.execute(insert, [session_id, answer])
    assert error_code(api, insert, [session_id, answer]) == UNIQUE_VIOLATION


# Each action once per attempt
def test_action_once_per_attempt(api):
    session_id = insert_session(api)
    insert = """
        insert into session_actions (
          session_id, case_id, investigation_action_id
        ) values (%s, %s, %s)
    """
    params = [session_id, PUBLIC_CASE_ID, ECG_ACTION_ID]
    api.execute(insert, params)
    assert error_code(api, insert, params) == UNIQUE_VIOLATION


# A move cannot be spent on another case's action
def test_action_must_match_session_case(api):
    session_id = insert_session(api)
    code = error_code(
        api,
        """
        insert into session_actions (
          session_id, case_id, investigation_action_id
        ) values (%s, %s, %s)
        """,
        [session_id, ORG_CASE_ID, ORG_CASE_ACTION_ID],
    )
    assert code == FOREIGN_KEY_VIOLATION


# Authors and admins must belong to an organisation
def test_staff_need_an_org(api):
    code = error_code(
        api,
        "update users set organization_id = null where id = %s",
        [AUTHOR_ID],
    )
    assert code == CHECK_VIOLATION


# Every case belongs to a discipline
def test_case_needs_discipline(api):
    code = error_code(
        api,
        "update cases set discipline_id = null where id = %s",
        [PUBLIC_CASE_ID],
    )
    assert code == NOT_NULL_VIOLATION


# A published case must have a correct answer (S12)
def test_published_case_needs_answer(api):
    code = error_code(
        api,
        "update cases set correct_category_id = null where id = %s",
        [PUBLIC_CASE_ID],
    )
    assert code == CHECK_VIOLATION


# --- Authoring: users, join codes, audit, versions ---


# Every seed profile has its login's email and the universities have
# join codes; the internal org has none
def test_seed_emails_and_join_codes(admin):
    missing = admin.execute(
        """
        select count(*)::int as n from users u
          join auth.users a on a.id = u.id
         where u.email is distinct from a.email
        """
    ).fetchone()
    assert missing["n"] == 0
    codes = admin.execute(
        "select type::text, join_code from organizations order by name"
    ).fetchall()
    assert [(row["type"], bool(row["join_code"])) for row in codes] == [
        ("internal", False),
        ("university", True),
        ("university", True),
    ]


# The API may change only role, org, email and display name of a user,
# and may never delete users or organisations (S18)
@pytest.mark.parametrize(
    "statement",
    [
        "update users set accepted_terms_at = now()",
        "update users set id = id",
        "delete from users",
        "delete from organizations",
    ],
)
def test_api_user_and_org_limits(api, statement):
    assert error_code(api, statement) == PERMISSION_DENIED


# ...but the columns it needs are writable
def test_api_updates_member_columns(api):
    row = api.execute(
        """
        update users
           set display_name = 'Dr. A', email = 'renamed@example.com'
         where id = %s
        returning display_name, email
        """,
        [AUTHOR_ID],
    ).fetchone()
    assert row == {"display_name": "Dr. A", "email": "renamed@example.com"}


# Stored emails are copies that can lag behind a change, so two
# profiles may briefly share one; Supabase Auth owns uniqueness
def test_email_copies_may_repeat(api):
    row = api.execute(
        "update users set email = 'ADMIN@example.com' where id = %s"
        " returning email",
        [AUTHOR_ID],
    ).fetchone()
    assert row["email"] == "ADMIN@example.com"


# An org's audit history keeps it from being deleted (never blanked)
def test_org_with_history_cannot_be_deleted(admin):
    org_id = admin.execute(
        "insert into organizations (name, type) values ('Gone', 'university')"
        " returning id"
    ).fetchone()["id"]
    admin.execute(
        """
        insert into role_changes (
          user_id, changed_by, from_role, to_role, to_org_id, reason
        ) values (%s, %s, 'player', 'player', %s, 'join')
        """,
        [PLAYER_ID, PLAYER_ID, org_id],
    )
    code = error_code(
        admin, "delete from organizations where id = %s", [org_id]
    )
    assert code == FOREIGN_KEY_VIOLATION


# Display names are 1-80 characters, not just spaces
@pytest.mark.parametrize("name", ["", "   ", "x" * 81])
def test_display_name_length(api, name):
    code = error_code(
        api,
        "update users set display_name = %s where id = %s",
        [name, AUTHOR_ID],
    )
    assert code == CHECK_VIOLATION


# Join codes: 8 unambiguous characters, universities only, unique
@pytest.mark.parametrize(
    ("org_id", "code", "expected"),
    [
        (NORTHFIELD_ORG_ID, "NRTH-FD2", CHECK_VIOLATION),  # dash stored
        (NORTHFIELD_ORG_ID, "nrthfd26", CHECK_VIOLATION),  # lower case
        (NORTHFIELD_ORG_ID, "NRTHF0D2", CHECK_VIOLATION),  # 0 excluded
        (NORTHFIELD_ORG_ID, "STHBNK27", UNIQUE_VIOLATION),  # Southbank's
        (INTERNAL_ORG_ID, "ABCDEFGH", CHECK_VIOLATION),  # not a university
    ],
    ids=["dash", "lower", "zero", "taken", "internal"],
)
def test_join_code_rules(api, org_id, code, expected):
    assert (
        error_code(
            api,
            "update organizations set join_code = %s where id = %s",
            [code, org_id],
        )
        == expected
    )


# A role change records something that actually changed
def test_role_change_must_change_something(api):
    insert = """
        insert into role_changes (
          user_id, changed_by, from_role, to_role,
          from_org_id, to_org_id, reason
        ) values (%s, %s, 'player', %s, %s, %s, %s)
    """
    api.execute(
        insert,
        [PLAYER_ID, ADMIN_ID, "player", None, NORTHFIELD_ORG_ID, "join"],
    )
    code = error_code(
        api, insert, [PLAYER_ID, ADMIN_ID, "player", None, None, "leave"]
    )
    assert code == CHECK_VIOLATION
    code = error_code(
        api,
        insert,
        [PLAYER_ID, ADMIN_ID, "author", None, None, "because"],
    )
    assert code == CHECK_VIOLATION


# Cases start at version 1, which can only go up from there
def test_case_version(api):
    row = api.execute(
        "select version from cases where id = %s", [PUBLIC_CASE_ID]
    ).fetchone()
    assert row["version"] == 1
    code = error_code(
        api, "update cases set version = 0 where id = %s", [PUBLIC_CASE_ID]
    )
    assert code == CHECK_VIOLATION


# A review note, when given, has some text
def test_status_change_note(api):
    insert = """
        insert into case_status_changes (
          case_id, from_status, to_status, changed_by, note
        ) values (%s, 'published', 'draft', %s, %s)
    """
    api.execute(insert, [PUBLIC_CASE_ID, ADMIN_ID, "Fix the ECG result"])
    code = error_code(api, insert, [PUBLIC_CASE_ID, ADMIN_ID, "  "])
    assert code == CHECK_VIOLATION


# --- player_stats view ---


# The seed player's stats row (None before any ended attempt)
def stats_for(conn):
    return conn.execute(
        """
        select total_score, current_streak, cases_completed
          from player_stats where user_id = %s
        """,
        [PLAYER_ID],
    ).fetchone()


# A solved retry counts once, and the streak runs across cases
def test_stats_count_retry_once_and_streak(api):
    answer = category_id(api, "adverse-drug-reaction")
    # Public case: miss, then solved on the retry
    end_attempt(api, answer, (False, 0), completed_at="2026-01-01")
    end_attempt(
        api,
        answer,
        (True, 600),
        attempt=2,
        starting_points=750,
        points_remaining=600,
        completed_at="2026-01-02",
    )
    # Org case: solved first time
    end_attempt(
        api, answer, (True, 900), case_id=ORG_CASE_ID, completed_at="2026-01-03"
    )
    assert stats_for(api) == {
        "total_score": 1500,
        "current_streak": 2,
        "cases_completed": 2,
    }


# A failed attempt breaks the streak; a reveal completes the case
def test_stats_fail_and_reveal(api):
    answer = category_id(api, "adverse-drug-reaction")
    end_attempt(api, answer, (True, 900), completed_at="2026-01-01")
    # Org case: pool ran out, then the player revealed the answer
    end_attempt(
        api,
        answer,
        case_id=ORG_CASE_ID,
        points_remaining=0,
        completed_at="2026-01-02",
        revealed_at="2026-01-02",
    )
    assert stats_for(api) == {
        "total_score": 900,
        "current_streak": 0,
        "cases_completed": 2,
    }


# Attempts still being played do not count
def test_stats_ignore_in_progress(api):
    insert_session(api)
    assert stats_for(api) is None


# --- Public-share consent (H4) ---


# Record a clinical review (H6) of the current version, dated `on`
# (default today, UTC)
def reviewed(api, case_id, on="(now() at time zone 'utc')::date"):
    api.execute(
        "update cases set clinical_reviewer_name = 'Dr Ada Reviewer',"
        " clinical_reviewer_credentials = 'MBBS, MRCP',"
        f" clinical_reviewed_on = {on},"
        " clinical_reviewed_version = version where id = %s",
        [case_id],
    )


# Put the Northfield case in review as a public case
def public_in_review(api):
    api.execute(
        "update cases set status = 'in_review', visibility = 'public'"
        " where id = %s",
        [ORG_CASE_ID],
    )


# Record the org admin's consent on the Northfield case
def consent(api):
    api.execute(
        "update cases set public_consent_by = %s, public_consent_at = now()"
        " where id = %s",
        [AUTHOR_ID, ORG_CASE_ID],
    )


# The consent columns of the Northfield case
def consent_of(api):
    return api.execute(
        "select public_consent_by, public_consent_at, updated_at"
        " from cases where id = %s",
        [ORG_CASE_ID],
    ).fetchone()


# A university's public case can't go live without its consent
def test_public_publish_needs_consent(api):
    public_in_review(api)
    reviewed(api, ORG_CASE_ID)
    statement = "update cases set status = 'published' where id = %s"
    assert error_code(api, statement, [ORG_CASE_ID]) == CHECK_VIOLATION
    consent(api)
    api.execute(statement, [ORG_CASE_ID])


# A live university case can't switch to public, not even with consent
# set in the same update
@pytest.mark.parametrize("extra", ["", ", public_consent_at = now()"])
def test_published_case_cannot_turn_public(api, extra):
    row = api.execute(
        "select status, visibility from cases where id = %s", [ORG_CASE_ID]
    ).fetchone()
    assert row == {"status": "published", "visibility": "org"}
    statement = f"update cases set visibility = 'public'{extra} where id = %s"
    assert error_code(api, statement, [ORG_CASE_ID]) == CHECK_VIOLATION


# Our own team's public cases need no consent
def test_internal_public_publish_needs_none(api):
    reviewed(api, PUBLIC_CASE_ID)
    api.execute(
        "update cases set status = 'in_review' where id = %s",
        [PUBLIC_CASE_ID],
    )
    api.execute(
        "update cases set status = 'published' where id = %s",
        [PUBLIC_CASE_ID],
    )


# Consent is given only while the case is in review
def test_consent_only_in_review(api):
    api.execute(
        "update cases set status = 'draft', visibility = 'public'"
        " where id = %s",
        [ORG_CASE_ID],
    )
    statement = (
        "update cases set public_consent_by = %s,"
        " public_consent_at = now() where id = %s"
    )
    params = [AUTHOR_ID, ORG_CASE_ID]
    assert error_code(api, statement, params) == CHECK_VIOLATION


# A consenting user needs a time on record
def test_consent_needs_time(api):
    public_in_review(api)
    statement = "update cases set public_consent_by = %s where id = %s"
    params = [AUTHOR_ID, ORG_CASE_ID]
    assert error_code(api, statement, params) == CHECK_VIOLATION


# Going back to draft or changing visibility clears the consent
@pytest.mark.parametrize("change", ["status = 'draft'", "visibility = 'org'"])
def test_consent_cleared(api, change):
    public_in_review(api)
    consent(api)
    api.execute(f"update cases set {change} where id = %s", [ORG_CASE_ID])
    row = consent_of(api)
    assert (row["public_consent_by"], row["public_consent_at"]) == (
        None,
        None,
    )


# --- Clinical review (H6) ---

PUBLISH = "update cases set status = 'published' where id = %s"


# Put the Northfield case in review, its content last changed `ago`
def in_review(api, ago="1 day"):
    api.execute(
        "update cases set status = 'in_review',"
        f" content_changed_at = now() - interval '{ago}' where id = %s",
        [ORG_CASE_ID],
    )


# No case goes live without a review
def test_publish_needs_review(api):
    in_review(api)
    assert error_code(api, PUBLISH, [ORG_CASE_ID]) == CHECK_VIOLATION
    reviewed(api, ORG_CASE_ID)
    api.execute(PUBLISH, [ORG_CASE_ID])


# A review from before the last content change doesn't count
def test_publish_needs_review_after_edit(api):
    in_review(api)
    reviewed(api, ORG_CASE_ID, on="current_date - 3")
    assert error_code(api, PUBLISH, [ORG_CASE_ID]) == CHECK_VIOLATION


# A content change after the review voids it, even on the same day; a
# save that changed nothing doesn't
def test_publish_needs_review_of_version(api):
    in_review(api, ago="0 days")
    reviewed(api, ORG_CASE_ID)
    api.execute(
        "update cases set version = version + 1,"
        " content_version = version + 1 where id = %s",
        [ORG_CASE_ID],
    )
    assert error_code(api, PUBLISH, [ORG_CASE_ID]) == CHECK_VIOLATION
    reviewed(api, ORG_CASE_ID)
    api.execute(
        "update cases set version = version + 1 where id = %s", [ORG_CASE_ID]
    )
    api.execute(PUBLISH, [ORG_CASE_ID])


# A review of an unknown version can't publish
def test_publish_needs_known_version(api):
    in_review(api)
    reviewed(api, ORG_CASE_ID)
    api.execute(
        "update cases set clinical_reviewed_version = null where id = %s",
        [ORG_CASE_ID],
    )
    assert error_code(api, PUBLISH, [ORG_CASE_ID]) == CHECK_VIOLATION


# Neither version can be ahead of the case, and a reviewed version
# needs a review
@pytest.mark.parametrize(
    "assignments",
    [
        "content_version = version + 1",
        "content_version = 0",
        "clinical_reviewed_version = version",
        "clinical_reviewer_name = 'Dr A', clinical_reviewer_credentials = 'X',"
        " clinical_reviewed_on = current_date,"
        " clinical_reviewed_version = version + 1",
    ],
)
def test_review_versions_in_range(api, assignments):
    statement = f"update cases set {assignments} where id = %s"
    assert error_code(api, statement, [ORG_CASE_ID]) == CHECK_VIOLATION


# A review 24 months old is overdue and can't publish
def test_publish_refuses_overdue_review(api):
    in_review(api, ago="3 years")
    reviewed(api, ORG_CASE_ID, on="current_date - interval '24 months'")
    assert error_code(api, PUBLISH, [ORG_CASE_ID]) == CHECK_VIOLATION


# Review dates can't be in the future
def test_review_date_not_future(api):
    statement = (
        "update cases set clinical_reviewer_name = 'Dr A',"
        " clinical_reviewer_credentials = 'MBBS',"
        " clinical_reviewed_on = current_date + 2 where id = %s"
    )
    assert error_code(api, statement, [ORG_CASE_ID]) == CHECK_VIOLATION


# Name, credentials and date are set together, and never blank
@pytest.mark.parametrize(
    "assignments",
    [
        "clinical_reviewed_on = current_date",
        "clinical_reviewer_name = 'Dr A'",
        "clinical_reviewer_name = ' ', clinical_reviewer_credentials = 'X',"
        " clinical_reviewed_on = current_date",
        "clinical_reviewer_name = repeat('x', 121),"
        " clinical_reviewer_credentials = 'X',"
        " clinical_reviewed_on = current_date",
    ],
)
def test_review_fields_complete(api, assignments):
    statement = f"update cases set {assignments} where id = %s"
    assert error_code(api, statement, [ORG_CASE_ID]) == CHECK_VIOLATION


# A published case can't lose its review
def test_published_review_kept(api):
    in_review(api)
    reviewed(api, ORG_CASE_ID)
    api.execute(PUBLISH, [ORG_CASE_ID])
    clear = (
        "update cases set clinical_reviewer_name = null,"
        " clinical_reviewer_credentials = null,"
        " clinical_reviewed_on = null,"
        " clinical_reviewed_version = null where id = %s"
    )
    assert error_code(api, clear, [ORG_CASE_ID]) == CHECK_VIOLATION


# Cases published before H6 stay live without a review (decision 28)
def test_legacy_published_case_untouched(api):
    row = api.execute(
        "select status, clinical_reviewed_on from cases where id = %s",
        [PUBLIC_CASE_ID],
    ).fetchone()
    assert row == {"status": "published", "clinical_reviewed_on": None}
    api.execute(
        "update cases set hint_limit = hint_limit where id = %s",
        [PUBLIC_CASE_ID],
    )


# Recording a review is not an edit: updated_at stays
def test_review_keeps_updated_at(api):
    before = api.execute(
        "select updated_at from cases where id = %s", [ORG_CASE_ID]
    ).fetchone()["updated_at"]
    reviewed(api, ORG_CASE_ID)
    after = api.execute(
        "select updated_at from cases where id = %s", [ORG_CASE_ID]
    ).fetchone()["updated_at"]
    assert after == before
