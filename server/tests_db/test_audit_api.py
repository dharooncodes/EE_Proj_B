# Author:      Wajid Ali Saleem Chaudhry
# Description: Audit log tests (compliance H3) against the local
#              Supabase stack: each audited action writes one row with
#              names and counts only, failed actions write none, the
#              table is append-only and GET /admin/audit pages it.

import uuid
from datetime import UTC, datetime

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

from app.db.pool import create_pool
from app.main import create_app
from app.services.audit import AUDIT_PAGE_SIZE
from tests.helpers import SteppedUpIssuer, password_typed
from tests_db.helpers import ADMIN_URL, API_URL, error_code

ADMIN = "11111111-1111-4111-8111-000000000001"
AUTHOR = "11111111-1111-4111-8111-000000000002"  # Northfield
STUDENT = "11111111-1111-4111-8111-000000000004"  # Northfield player
ORG_ADMIN = "11111111-1111-4111-8111-000000000005"  # Northfield
NORTHFIELD = "00000000-0000-4000-8000-000000000002"
SEED_ORGS = [
    "00000000-0000-4000-8000-000000000001",
    NORTHFIELD,
    "00000000-0000-4000-8000-000000000003",
]
SEED_CASES = [
    "22222222-2222-4222-8222-000000000001",
    "22222222-2222-4222-8222-000000000002",
    "22222222-2222-4222-8222-000000000003",
]

# --- Setup ---


# Superuser connection that commits each statement (for setup)
@pytest.fixture(scope="module")
def admin_db():
    with psycopg.connect(
        ADMIN_URL, autocommit=True, row_factory=dict_row
    ) as conn:
        yield conn


# Only rows written during one test are looked at, so rows other
# files leave behind never interfere
@pytest.fixture(autouse=True)
def since(admin_db):
    start = admin_db.execute("select clock_timestamp() as t").fetchone()["t"]
    code = admin_db.execute(
        "select join_code from organizations where id = %s", [NORTHFIELD]
    ).fetchone()["join_code"]
    yield start
    admin_db.execute("delete from cases where not (id = any(%s))", [SEED_CASES])
    admin_db.execute(
        "delete from organizations where not (id = any(%s))", [SEED_ORGS]
    )
    admin_db.execute(
        "update organizations set join_code = %s where id = %s",
        [code, NORTHFIELD],
    )
    admin_db.execute(
        "update users set role = 'player', organization_id = %s where id = %s",
        [NORTHFIELD, STUDENT],
    )
    admin_db.execute(
        "delete from audit_events where occurred_at >= %s", [start]
    )


# The real app over the least-privilege pool
@pytest.fixture(scope="module")
def client():
    issuer = SteppedUpIssuer()
    pool = create_pool(API_URL)
    with TestClient(create_app(pool, issuer.verifier)) as client:
        client.issuer = issuer
        yield client
    pool.close()


# Request as user_id, password just typed:
# call(client, ADMIN, "get", "/admin/audit")
def call(client, user_id, method, path, body=None):
    auth = client.issuer.auth(user_id, claims={"amr": password_typed()})
    return client.request(method, path, json=body, headers=auth)


# Audit rows written since the test began, oldest first
def rows_since(admin_db, since, action=None):
    return admin_db.execute(
        "select * from audit_events where occurred_at >= %s"
        " and (%s::text is null or action = %s)"
        " order by occurred_at, id",
        [since, action, action],
    ).fetchall()


# The discipline id a draft needs
@pytest.fixture(scope="module")
def discipline(admin_db):
    return admin_db.execute(
        "select id::text from disciplines where slug = 'internal-medicine'"
    ).fetchone()["id"]


# A bare draft body
def draft(discipline, **overrides):
    return {
        "title": "Audit draft",
        "summary": "",
        "disciplineId": discipline,
        "patientName": "Ada Patient",
        "patientAge": 54,
        "patientSex": "Female",
        "history": [{"section": "Complaint", "body": "Dyspnoea"}],
    } | overrides


# Create a draft as AUTHOR; returns the editor document
def create(client, discipline):
    res = call(client, AUTHOR, "post", "/author/cases", draft(discipline))
    assert res.status_code == 201, res.text
    return res.json()


# --- Case actions ---


# Creating a case logs its row counts against the author's org
def test_case_create(client, admin_db, since, discipline):
    case = create(client, discipline)
    (row,) = rows_since(admin_db, since, "case.create")
    assert str(row["actor_id"]) == AUTHOR
    assert str(row["target_id"]) == case["id"]
    assert str(row["organization_id"]) == NORTHFIELD
    assert row["summary"]["sections"]["history"] == 1
    assert row["summary"]["version"] == 1


# A save logs changed field names and row counts, never the text
def test_case_save(client, admin_db, since, discipline):
    case = create(client, discipline)
    body = draft(
        discipline,
        title="Secret new title",
        history=[],
        version=case["version"],
    )
    res = call(client, AUTHOR, "put", f"/author/cases/{case['id']}", body)
    assert res.status_code == 200, res.text
    (row,) = rows_since(admin_db, since, "case.save")
    assert row["summary"] == {
        "fields": ["title"],
        "sections": {"history": {"added": 0, "changed": 0, "removed": 1}},
        "version": case["version"] + 1,
    }
    assert "Secret" not in str(row["summary"])


# A refused save (stale version) leaves no audit row
def test_failed_save_not_logged(client, admin_db, since, discipline):
    case = create(client, discipline)
    body = draft(discipline, version=case["version"] + 5)
    res = call(client, AUTHOR, "put", f"/author/cases/{case['id']}", body)
    assert res.status_code == 409
    assert rows_since(admin_db, since, "case.save") == []


# Deleting a draft logs it, and the row outlives the case
def test_case_delete(client, admin_db, since, discipline):
    case = create(client, discipline)
    res = call(client, AUTHOR, "delete", f"/author/cases/{case['id']}")
    assert res.status_code == 204
    (row,) = rows_since(admin_db, since, "case.delete")
    assert str(row["target_id"]) == case["id"]


# A status change logs from/to and the attestation, not the note
def test_status_change(client, admin_db, since, discipline):
    case = create(client, discipline)
    admin_db.execute(
        "update cases set status = 'in_review' where id = %s", [case["id"]]
    )
    res = call(
        client,
        ORG_ADMIN,
        "post",
        f"/author/cases/{case['id']}/status",
        {"version": 1, "to": "draft", "note": "Private reviewer note"},
    )
    assert res.status_code == 200, res.text
    (row,) = rows_since(admin_db, since, "case.status_change")
    assert str(row["actor_id"]) == ORG_ADMIN
    assert row["summary"] == {
        "from": "in_review",
        "to": "draft",
        "attestedNoPhi": False,
    }


# The university's public-share approval is logged with the version
def test_public_consent(client, admin_db, since, discipline):
    case = create(client, discipline)
    admin_db.execute(
        "update cases set status = 'in_review', visibility = 'public'"
        " where id = %s",
        [case["id"]],
    )
    res = call(
        client,
        ORG_ADMIN,
        "post",
        f"/author/cases/{case['id']}/public-consent",
        {"version": 1, "agreeLicence": True},
    )
    assert res.status_code == 200, res.text
    (row,) = rows_since(admin_db, since, "case.public_consent")
    assert str(row["actor_id"]) == ORG_ADMIN
    assert str(row["organization_id"]) == NORTHFIELD
    assert row["summary"] == {"version": case["version"]}


# A clinical review is logged with changed field names, never the
# reviewer's name or credentials (H6, decision 30)
def test_clinical_review(client, admin_db, since, discipline):
    case = create(client, discipline)
    url = f"/author/cases/{case['id']}/clinical-review"
    body = {
        "version": 1,
        "reviewerName": "Dr Secret Name",
        "reviewerCredentials": "MBBS",
        "reviewedOn": datetime.now(UTC).date().isoformat(),
    }
    assert call(client, ORG_ADMIN, "put", url, body).status_code == 200
    body["reviewerCredentials"] = "MBBS, MRCP"
    assert call(client, ORG_ADMIN, "put", url, body).status_code == 200
    first, second = rows_since(admin_db, since, "case.clinical_review")
    assert str(first["organization_id"]) == NORTHFIELD
    assert first["summary"] == {
        "fields": [
            "clinicalReviewerName",
            "clinicalReviewerCredentials",
            "clinicalReviewedOn",
        ],
        "version": case["version"],
    }
    assert second["summary"]["fields"] == ["clinicalReviewerCredentials"]
    assert "Secret" not in str(first["summary"])


# --- Org and member actions ---


# Rotating a join code is logged without the code
def test_rotate_code(client, admin_db, since):
    res = call(client, ORG_ADMIN, "post", "/org/join-code")
    assert res.status_code == 200
    (row,) = rows_since(admin_db, since, "org.rotate_code")
    assert str(row["organization_id"]) == NORTHFIELD
    assert row["summary"] == {}
    assert res.json()["joinCode"] not in str(row["summary"])


# A personal export is logged with its subject, and no data
def test_user_export(client, admin_db, since):
    res = call(client, STUDENT, "get", "/me/export")
    assert res.status_code == 200
    (row,) = rows_since(admin_db, since, "user.export")
    assert str(row["actor_id"]) == STUDENT
    assert row["target_type"] == "user"
    assert row["target_id"] is None
    assert row["summary"] == {}


# An org export is logged with counts only, and a missing org with none
def test_org_export(client, admin_db, since):
    res = call(client, ADMIN, "get", f"/admin/orgs/{NORTHFIELD}/export")
    assert res.status_code == 200
    (row,) = rows_since(admin_db, since, "org.export")
    assert row["target_type"] == "organization"
    assert str(row["target_id"]) == NORTHFIELD
    assert str(row["organization_id"]) == NORTHFIELD
    assert set(row["summary"]) == {"members", "cases", "attempts"}
    assert row["summary"]["members"] == len(res.json()["members"])
    missing = call(client, ADMIN, "get", f"/admin/orgs/{uuid.uuid4()}/export")
    assert missing.status_code == 404
    assert len(rows_since(admin_db, since, "org.export")) == 1


# Provisioning a university logs its name
def test_org_create(client, admin_db, since):
    name = f"Audit Uni {uuid.uuid4().hex[:8]}"
    res = call(client, ADMIN, "post", "/admin/orgs", {"name": name})
    assert res.status_code == 201, res.text
    (row,) = rows_since(admin_db, since, "org.create")
    assert str(row["target_id"]) == res.json()["id"]
    assert row["summary"] == {"name": name}


# An org admin promoting a member is logged with both roles
def test_role_change(client, admin_db, since):
    res = call(
        client,
        ORG_ADMIN,
        "patch",
        f"/org/members/{STUDENT}",
        {"role": "author"},
    )
    assert res.status_code == 200, res.text
    (row,) = rows_since(admin_db, since, "member.role_change")
    assert str(row["actor_id"]) == ORG_ADMIN
    assert str(row["target_id"]) == STUDENT
    assert row["summary"]["fromRole"] == "player"
    assert row["summary"]["toRole"] == "author"
    assert row["summary"]["toOrgId"] == NORTHFIELD


# --- Append-only ---


# The API's role may add rows but never change or remove them
def test_append_only_for_api():
    with psycopg.connect(API_URL) as conn:
        assert (
            error_code(conn, "update audit_events set action = 'x.y'")
            == "42501"
        )
        assert error_code(conn, "delete from audit_events") == "42501"


# --- GET /admin/audit ---


# Newest first, with actor and org by name and the paging details
def test_admin_reads_log(client, since, discipline):
    create(client, discipline)
    call(client, ORG_ADMIN, "post", "/org/join-code")
    res = call(client, ADMIN, "get", "/admin/audit")
    assert res.status_code == 200
    page = res.json()
    assert page["page"] == 1
    assert page["pageSize"] == AUDIT_PAGE_SIZE
    first, second = page["events"][:2]
    assert first["action"] == "org.rotate_code"
    assert second["action"] == "case.create"
    assert second["actor"]["id"] == AUTHOR
    assert second["organization"]["id"] == NORTHFIELD


# Filters narrow by action group and by org
def test_filters(client, since, discipline):
    create(client, discipline)
    call(client, ORG_ADMIN, "post", "/org/join-code")
    res = call(client, ADMIN, "get", f"/admin/audit?group=org&org={NORTHFIELD}")
    actions = {event["action"] for event in res.json()["events"]}
    assert "org.rotate_code" in actions
    assert all(action.startswith("org.") for action in actions)
    other = SEED_ORGS[2]
    res = call(client, ADMIN, "get", f"/admin/audit?org={other}&group=case")
    assert all(
        event["organization"]["id"] == other for event in res.json()["events"]
    )


# An unknown group is refused (400), not an empty page
def test_unknown_group(client):
    res = call(client, ADMIN, "get", "/admin/audit?group=secrets")
    assert res.status_code == 400


# Nobody but an internal admin may read the log (decision 14)
@pytest.mark.parametrize("user_id", [ORG_ADMIN, AUTHOR, STUDENT])
def test_others_refused(client, user_id):
    res = call(client, user_id, "get", "/admin/audit")
    assert res.status_code == 403
