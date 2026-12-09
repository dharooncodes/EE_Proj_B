# Author:      Wajid Ali Saleem Chaudhry
# Description: Case problem report tests (compliance H5) against the
#              local Supabase stack: filing and its limits, who sees
#              which queue (tenant isolation), resolve/reopen with
#              audit rows, the reporter kept hidden, export, deletes
#              and retention.

import json
import uuid

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

from app.db.pool import create_pool
from app.main import create_app
from tests.helpers import SteppedUpIssuer
from tests_db.helpers import ADMIN_URL, API_URL, enrol, error_code, make_account

ADMIN = "11111111-1111-4111-8111-000000000001"
AUTHOR = "11111111-1111-4111-8111-000000000002"  # Northfield
OUTSIDER = "11111111-1111-4111-8111-000000000003"  # player, no org
STUDENT = "11111111-1111-4111-8111-000000000004"  # Northfield player
ORG_ADMIN = "11111111-1111-4111-8111-000000000005"  # Northfield
SOUTH_ADMIN = "11111111-1111-4111-8111-0000000000a5"  # made below
SOUTHBANK = "00000000-0000-4000-8000-000000000003"
INTERNAL_PUBLIC = "22222222-2222-4222-8222-000000000001"
NORTHFIELD_ORG = "22222222-2222-4222-8222-000000000002"
REPORT = {"category": "clinical_error", "details": "Dose is ten-fold"}

# --- Setup ---


# Superuser connection that commits each statement (for setup)
@pytest.fixture(scope="module")
def admin_db():
    with psycopg.connect(
        ADMIN_URL, autocommit=True, row_factory=dict_row
    ) as conn:
        yield conn


# A Southbank org admin, and a public copy of Northfield's seed case,
# for the whole module
@pytest.fixture(scope="module")
def northfield_public(admin_db):
    make_account(admin_db, SOUTH_ADMIN, role="org_admin", org_id=SOUTHBANK)
    enrol(admin_db, SOUTH_ADMIN)
    case_id = admin_db.execute(
        """
        insert into cases
        select (jsonb_populate_record(
                  null::cases,
                  to_jsonb(c) || jsonb_build_object(
                    'id', gen_random_uuid(), 'visibility', 'public',
                    'title', 'Northfield public copy')
               )).*
          from cases c where c.id = %s
        returning id::text
        """,
        [NORTHFIELD_ORG],
    ).fetchone()["id"]
    yield case_id
    admin_db.execute("delete from cases where id = %s", [case_id])
    admin_db.execute("delete from auth.users where id = %s", [SOUTH_ADMIN])


# Each test starts with no reports and removes its audit rows
@pytest.fixture(autouse=True)
def since(admin_db):
    start = admin_db.execute("select clock_timestamp() as t").fetchone()["t"]
    admin_db.execute("delete from case_reports")
    yield start
    admin_db.execute("delete from case_reports")
    admin_db.execute(
        "delete from audit_events where occurred_at >= %s"
        " and action like 'case_report.%%'",
        [start],
    )


# The real app over the least-privilege pool
@pytest.fixture(scope="module")
def issuer():
    return SteppedUpIssuer()


@pytest.fixture(scope="module")
def client(issuer):
    pool = create_pool(API_URL)
    with TestClient(create_app(pool, issuer.verifier)) as client:
        yield client
    pool.close()


# as_(STUDENT).post(path, body) / .get(path)
@pytest.fixture
def as_(client, issuer):
    # Calls made as one user
    class As:
        # Remember the caller's token
        def __init__(self, user_id):
            self.headers = issuer.auth(user_id)

        # GET path
        def get(self, path):
            return client.get(path, headers=self.headers)

        # POST body to path
        def post(self, path, body=None):
            return client.post(path, json=body, headers=self.headers)

    return As


# Status code and error code of a failed reply
def error_of(res):
    return res.status_code, res.json()["error"]["code"]


# File REPORT on case_id as user and return the new report's id
def file(as_, user, case_id, body=REPORT):
    res = as_(user).post(f"/cases/{case_id}/reports", body)
    assert res.status_code == 201, res.text
    return res.json()["id"]


# Case ids in user's open queue
def queue_cases(as_, user, status="open"):
    res = as_(user).get(f"/reports?status={status}")
    assert res.status_code == 200, res.text
    return {r["case"]["id"] for r in res.json()["reports"]}


# --- Filing ---


# Any player reports a case they can see, once while it is open
def test_file_report(as_, admin_db):
    report_id = file(as_, STUDENT, NORTHFIELD_ORG)
    row = admin_db.execute(
        "select r.*, c.version from case_reports r"
        " join cases c on c.id = r.case_id where r.id = %s",
        [report_id],
    ).fetchone()
    assert str(row["reporter_id"]) == STUDENT
    assert row["status"] == "open"
    assert row["case_version"] == row["version"]

    again = as_(STUDENT).post(f"/cases/{NORTHFIELD_ORG}/reports", REPORT)
    assert error_of(again) == (409, "REPORT_OPEN")
    # Another player may still report the same case
    file(as_, ORG_ADMIN, NORTHFIELD_ORG)


# A case the player can't see is a 404, like a missing one (S7)
@pytest.mark.parametrize(
    "case_id", [NORTHFIELD_ORG, str(uuid.uuid4()), "not-a-uuid"]
)
def test_hidden_case_is_404(as_, case_id):
    res = as_(OUTSIDER).post(f"/cases/{case_id}/reports", REPORT)
    assert error_of(res) == (404, "NOT_FOUND")


@pytest.mark.parametrize(
    "body",
    [
        {"category": "rude", "details": "x"},
        {"category": "other", "details": "   "},
        {"category": "other", "details": "x" * 1001},
        {"details": "no category"},
    ],
)
def test_bad_report_is_400(as_, body):
    res = as_(STUDENT).post(f"/cases/{INTERNAL_PUBLIC}/reports", body)
    assert res.status_code == 400


def test_report_needs_sign_in(client):
    res = client.post(f"/cases/{INTERNAL_PUBLIC}/reports", json=REPORT)
    assert res.status_code == 401


# The 11th report in a day is refused (decision 24)
def test_daily_limit(as_, admin_db):
    admin_db.execute(
        """
        insert into case_reports (
          case_id, case_version, reporter_id, category, details,
          status, resolved_at
        )
        select %s, 1, %s, 'other', 'old', 'resolved', now()
          from generate_series(1, 10)
        """,
        [INTERNAL_PUBLIC, STUDENT],
    )
    res = as_(STUDENT).post(f"/cases/{NORTHFIELD_ORG}/reports", REPORT)
    assert error_of(res) == (429, "REPORT_LIMIT")
    # Yesterday's reports don't count
    admin_db.execute(
        "update case_reports set created_at = now() - interval '25 hours'"
    )
    file(as_, STUDENT, NORTHFIELD_ORG)


# --- Queues ---


# Each handler sees only the reports they handle (decision 21)
def test_queue_scoping(as_, northfield_public):
    for case_id in (INTERNAL_PUBLIC, NORTHFIELD_ORG, northfield_public):
        file(as_, STUDENT, case_id)

    assert queue_cases(as_, ORG_ADMIN) == {NORTHFIELD_ORG, northfield_public}
    assert queue_cases(as_, ADMIN) == {INTERNAL_PUBLIC, northfield_public}
    assert queue_cases(as_, SOUTH_ADMIN) == set()
    assert queue_cases(as_, ORG_ADMIN, "resolved") == set()
    for who in (AUTHOR, STUDENT, OUTSIDER):
        assert error_of(as_(who).get("/reports")) == (403, "FORBIDDEN")


# Handlers never learn who reported (decision 22)
def test_reporter_is_hidden(as_):
    file(as_, STUDENT, NORTHFIELD_ORG)
    body = as_(ORG_ADMIN).get("/reports").json()
    [report] = body["reports"]
    assert set(report) == {
        "id",
        "case",
        "caseVersion",
        "organization",
        "category",
        "details",
        "status",
        "resolutionNote",
        "resolvedAt",
        "createdAt",
    }
    assert STUDENT not in json.dumps(body)
    assert (body["total"], body["page"]) == (1, 1)


# --- Resolve and reopen ---


# A handler resolves with a note and reopens, each with an audit row;
# anyone else gets a 404
def test_resolve_and_reopen(as_, admin_db, since):
    report_id = file(as_, STUDENT, NORTHFIELD_ORG)
    path = f"/reports/{report_id}"

    for who in (ADMIN, SOUTH_ADMIN):
        res = as_(who).post(f"{path}/resolve", {})
        assert error_of(res) == (404, "NOT_FOUND")
    res = as_(AUTHOR).post(f"{path}/resolve", {})
    assert error_of(res) == (403, "FORBIDDEN")

    res = as_(ORG_ADMIN).post(f"{path}/resolve", {"note": "Fixed in v3"})
    assert res.status_code == 200, res.text
    assert res.json()["status"] == "resolved"
    assert res.json()["resolutionNote"] == "Fixed in v3"
    assert queue_cases(as_, ORG_ADMIN) == set()
    assert queue_cases(as_, ORG_ADMIN, "resolved") == {NORTHFIELD_ORG}
    again = as_(ORG_ADMIN).post(f"{path}/resolve", {})
    assert error_of(again) == (409, "REPORT_ALREADY_RESOLVED")

    res = as_(ORG_ADMIN).post(f"{path}/reopen")
    assert res.json()["status"] == "open"
    assert res.json()["resolutionNote"] is None
    again = as_(ORG_ADMIN).post(f"{path}/reopen")
    assert error_of(again) == (409, "REPORT_ALREADY_OPEN")

    rows = admin_db.execute(
        "select actor_id::text, action, target_id::text, summary"
        " from audit_events where occurred_at >= %s"
        " and action like 'case_report.%%' order by occurred_at",
        [since],
    ).fetchall()
    assert [r["action"] for r in rows] == [
        "case_report.resolve",
        "case_report.reopen",
    ]
    assert {r["actor_id"] for r in rows} == {ORG_ADMIN}
    assert {r["target_id"] for r in rows} == {report_id}
    # Never the note or details
    assert rows[0]["summary"] == {"caseId": NORTHFIELD_ORG}


# An internal admin resolves a university's public case report
def test_admin_resolves_public_case(as_, northfield_public):
    report_id = file(as_, STUDENT, northfield_public)
    res = as_(ADMIN).post(f"/reports/{report_id}/resolve", {})
    assert res.json()["status"] == "resolved"


# Reopening while the player has filed a newer open report is a 409
def test_reopen_with_newer_open_report(as_):
    first = file(as_, STUDENT, NORTHFIELD_ORG)
    as_(ORG_ADMIN).post(f"/reports/{first}/resolve", {})
    file(as_, STUDENT, NORTHFIELD_ORG)
    res = as_(ORG_ADMIN).post(f"/reports/{first}/reopen")
    assert error_of(res) == (409, "REPORT_OPEN")


def test_unknown_report_is_404(as_):
    for raw in (str(uuid.uuid4()), "nope"):
        res = as_(ORG_ADMIN).post(f"/reports/{raw}/resolve", {})
        assert error_of(res) == (404, "NOT_FOUND")


# --- Export, deletes and retention ---


# The player's own export lists their reports (H1)
def test_export_includes_reports(as_, client, issuer):
    file(as_, STUDENT, NORTHFIELD_ORG)
    data = as_(STUDENT).get("/me/export").json()
    [report] = data["caseReports"]
    assert report["case"]["id"] == NORTHFIELD_ORG
    assert report["details"] == REPORT["details"]
    assert report["status"] == "open"
    assert as_(ORG_ADMIN).get("/me/export").json()["caseReports"] == []


# Deleting the reporter keeps the report; deleting the case drops it
def test_deletes(admin):
    user = make_account(admin, str(uuid.uuid4()))
    report_id = admin.execute(
        "insert into case_reports (case_id, case_version, reporter_id,"
        " category, details) values (%s, 1, %s, 'other', 'x')"
        " returning id",
        [INTERNAL_PUBLIC, user],
    ).fetchone()["id"]
    admin.execute("delete from auth.users where id = %s", [user])
    row = admin.execute(
        "select reporter_id from case_reports where id = %s", [report_id]
    ).fetchone()
    assert row["reporter_id"] is None
    admin.execute(
        "delete from player_sessions where case_id = %s", [INTERNAL_PUBLIC]
    )
    admin.execute("delete from cases where id = %s", [INTERNAL_PUBLIC])
    gone = admin.execute(
        "select count(*) as n from case_reports where id = %s", [report_id]
    ).fetchone()["n"]
    assert gone == 0


# A note only on a resolved report, and resolved means a time
def test_status_constraints(admin):
    base = (
        "insert into case_reports (case_id, case_version, category,"
        f" details, status, resolution_note, resolved_at) values"
        f" ('{INTERNAL_PUBLIC}', 1, 'other', 'x', "
    )
    for values in (
        "'open', 'note', null)",
        "'resolved', null, null)",
        "'open', null, now())",
    ):
        assert error_code(admin, base + values) == "23514"


# The retention job drops reports resolved over a year ago, never
# open ones; the API can't delete reports at all
def test_trim_case_reports(admin_db, job, api):
    admin_db.execute(
        """
        insert into case_reports (
          case_id, case_version, category, details, status,
          resolved_at, created_at
        ) values
          (%(c)s, 1, 'other', 'old', 'resolved',
           now() - interval '366 days', now() - interval '400 days'),
          (%(c)s, 1, 'other', 'recent', 'resolved',
           now() - interval '364 days', now() - interval '400 days'),
          (%(c)s, 1, 'other', 'open', 'open', null,
           now() - interval '800 days')
        """,
        {"c": INTERNAL_PUBLIC},
    )
    trimmed = job.execute(
        "select app_private.trim_case_reports() as n"
    ).fetchone()["n"]
    assert trimmed == 1
    assert error_code(api, "delete from case_reports") == "42501"
    assert error_code(api, "select app_private.trim_case_reports()") == "42501"
