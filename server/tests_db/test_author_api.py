# Author:      Wajid Ali Saleem Chaudhry
# Description: Authoring API integration tests against the local
#              Supabase stack — org isolation (S5, the Phase 5 done-
#              when), whole-document saves, the review lifecycle and
#              its audit trail (S12), the played-case lock and the
#              clinical review (H6).

from datetime import UTC, datetime, timedelta

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

from app.db.pool import create_pool
from app.main import create_app
from tests.helpers import SteppedUpIssuer
from tests_db.helpers import ADMIN_URL, API_URL, enrol

# --- Seed accounts and content (supabase/seed.sql) ---

ADMIN = "11111111-1111-4111-8111-000000000001"
AUTHOR = "11111111-1111-4111-8111-000000000002"  # Northfield
OUTSIDER = "11111111-1111-4111-8111-000000000003"  # player, no org
STUDENT = "11111111-1111-4111-8111-000000000004"  # Northfield player
ORG_ADMIN = "11111111-1111-4111-8111-000000000005"  # Northfield
RIVAL = "11111111-1111-4111-8111-000000000006"  # Southbank author
RIVAL_ADMIN = "bbbbbbbb-0000-4000-8000-0000000000a1"  # Southbank admin
NORTHFIELD = "00000000-0000-4000-8000-000000000002"
SOUTHBANK = "00000000-0000-4000-8000-000000000003"
SEED_CASES = [
    "22222222-2222-4222-8222-000000000001",
    "22222222-2222-4222-8222-000000000002",
]

# --- Setup ---


# Superuser connection that commits each statement (for setup)
@pytest.fixture(scope="module")
def admin_db():
    with psycopg.connect(
        ADMIN_URL, autocommit=True, row_factory=dict_row
    ) as conn:
        yield conn


# Remove every case these tests made (attempts first: they restrict)
def remove_test_cases(admin_db):
    admin_db.execute(
        "delete from player_sessions where not (case_id = any(%s))",
        [SEED_CASES],
    )
    admin_db.execute("delete from cases where not (id = any(%s))", [SEED_CASES])


# Each test starts and ends with only the seed cases
@pytest.fixture(autouse=True)
def clean_cases(admin_db):
    remove_test_cases(admin_db)
    yield
    remove_test_cases(admin_db)


# The app under test, verifying tokens with a throwaway key
@pytest.fixture(scope="module")
def issuer():
    return SteppedUpIssuer()


# The real app over the least-privilege pool
@pytest.fixture(scope="module")
def client(issuer):
    pool = create_pool(API_URL)
    with TestClient(create_app(pool, issuer.verifier)) as client:
        yield client
    pool.close()


# Lookup ids the documents need
@pytest.fixture(scope="module")
def refs(admin_db):
    row = admin_db.execute(
        """
        select (select id::text from disciplines
                 where slug = 'internal-medicine') as discipline,
               (select id::text from hypothesis_categories
                 where slug = 'adverse-drug-reaction') as answer,
               (select id::text from hypothesis_categories
                 where slug = 'infection') as other_answer
        """
    ).fetchone()
    return row


# --- Helpers ---


# Calls the API as one user, each request with a fresh token
class As:
    # Remember who is calling
    def __init__(self, client, issuer, user_id):
        self.client = client
        self.headers = issuer.auth(user_id)

    # GET path
    def get(self, path):
        return self.client.get(path, headers=self.headers)

    # POST body to path
    def post(self, path, body=None):
        return self.client.post(path, json=body, headers=self.headers)

    # PUT body to path
    def put(self, path, body):
        return self.client.put(path, json=body, headers=self.headers)

    # DELETE path
    def delete(self, path):
        return self.client.delete(path, headers=self.headers)


# as_(AUTHOR).get("/author/cases")
@pytest.fixture
def as_(client, issuer):
    return lambda user_id: As(client, issuer, user_id)


# Status code and error code of a failed reply
def error_of(res):
    return res.status_code, res.json()["error"]["code"]


# Fields named by a reply's problem list
def problem_fields(res):
    return [problem["field"] for problem in res.json()["error"]["problems"]]


# A bare draft: just the fields the database insists on
def draft_doc(refs, **overrides):
    return {
        "title": "Draft case",
        "summary": "",
        "disciplineId": refs["discipline"],
        "patientName": "Ada Patient",
        "patientAge": 54,
        "patientSex": "Female",
    } | overrides


# A complete case, ready for review; new rows use keys
def ready_doc(refs, **overrides):
    return (
        draft_doc(
            refs,
            title="Sudden breathlessness",
            summary="Short of breath five days after knee surgery.",
            correctCategoryId=refs["answer"],
            history=[{"section": "Presenting complaint", "body": "Dyspnoea"}],
            vitals=[{"label": "SpO2", "value": "89", "unit": "%"}],
            timeline=[
                {
                    "source": "nurse",
                    "storyDay": 1,
                    "storyTime": "08:30",
                    "body": "Admitted from the ward",
                },
            ],
            actions=[
                {
                    "key": "ctpa",
                    "kind": "investigation",
                    "label": "CTPA",
                    "cost": 2,
                    "resultTitle": "CTPA",
                    "resultBody": "Clot",
                },
                {
                    "key": "ddimer",
                    "kind": "investigation",
                    "label": "D-dimer",
                    "cost": 1,
                    "resultTitle": "D-dimer",
                    "resultBody": "Raised",
                },
                {
                    "key": "consult",
                    "kind": "consult",
                    "label": "Consultant",
                    "cost": 0,
                    "resultTitle": "Advice",
                    "resultBody": "Think about her recent surgery",
                },
            ],
            symptoms=[
                {"name": "Pleuritic chest pain", "isKeySymptom": True},
                {"name": "Filling defect", "revealedBy": "ctpa"},
            ],
        )
        | overrides
    )


# Create a case as user_id; returns the editor document
def create(as_, user_id, doc):
    res = as_(user_id).post("/author/cases", doc)
    assert res.status_code == 201, res.text
    return res.json()


# A saved document sent back as a save body (ids kept, version set)
def as_save(case, **overrides):
    keep = [
        "title",
        "summary",
        "disciplineId",
        "difficulty",
        "visibility",
        "startingMoves",
        "hintLimit",
        "correctCategoryId",
        "patientName",
        "patientAge",
        "patientSex",
        "patientOccupation",
        "history",
        "vitals",
        "timeline",
        "actions",
        "symptoms",
        "version",
    ]
    return {field: case[field] for field in keep} | overrides


# Today's UTC date, as the API's clock sees it
def today():
    return datetime.now(UTC).date()


# A clinical review body dated `on` (today unless told otherwise) for
# a never-saved case; pass version for a later one
def review_body(on=None, **overrides):
    return {
        "version": 1,
        "reviewerName": "Dr Ada Reviewer",
        "reviewerCredentials": "MBBS, MRCP",
        "reviewedOn": (on or today()).isoformat(),
    } | overrides


# The case's current version, as user_id sees it
def version_of(as_, user_id, case_id):
    return as_(user_id).get(f"/author/cases/{case_id}").json()["version"]


# Record a clinical review (H6) as user_id, expecting success
def review(as_, user_id, case_id, on=None):
    res = as_(user_id).put(
        f"/author/cases/{case_id}/clinical-review",
        review_body(on, version=version_of(as_, user_id, case_id)),
    )
    assert res.status_code == 200, res.text
    return res.json()


# Move case_id to status `to` as user_id, expecting success; submit
# and publish carry the no-patient-information confirmation (C3), and
# a publish first records today's clinical review (H6)
def move(as_, user_id, case_id, to, note=None):
    if to == "published":
        review(as_, user_id, case_id)
    attest = to in ("in_review", "published")
    res = as_(user_id).post(
        f"/author/cases/{case_id}/status",
        {
            "version": version_of(as_, user_id, case_id),
            "to": to,
            "note": note,
            "attestNoPatientData": attest,
        },
    )
    assert res.status_code == 200, res.text
    return res.json()


# --- Who may use the authoring API ---


# Players are refused outright; no token is 401
def test_staff_only(as_, client):
    assert error_of(as_(STUDENT).get("/author/cases")) == (403, "FORBIDDEN")
    assert client.get("/author/cases").status_code == 401


# --- Creating ---


# A draft is created in the caller's org, version 1, with what the
# author may do next
def test_create_draft(as_, refs):
    case = create(as_, AUTHOR, draft_doc(refs))
    assert (case["status"], case["version"]) == ("draft", 1)
    assert case["organization"]["id"] == NORTHFIELD
    assert case["hasAttempts"] is False
    assert case["nextStatuses"] == ["in_review"]
    assert case["history"] == case["actions"] == []


# Draft rules come back as a problem list; ids can't be borrowed
def test_create_refusals(as_, refs):
    bad = draft_doc(refs, title=" ", patientAge=200)
    res = as_(AUTHOR).post("/author/cases", bad)
    assert error_of(res) == (400, "INVALID_CASE")
    assert problem_fields(res) == ["title", "patientAge"]

    borrowed = draft_doc(
        refs,
        history=[{"id": SEED_CASES[0], "section": "x", "body": "y"}],
    )
    res = as_(AUTHOR).post("/author/cases", borrowed)
    assert error_of(res) == (400, "UNKNOWN_ROW")

    unknown = draft_doc(refs, disciplineId=SEED_CASES[0])
    assert error_of(as_(AUTHOR).post("/author/cases", unknown)) == (
        400,
        "INVALID_INPUT",
    )


# --- Org isolation (S5) — the Phase 5 done-when ---


# A Southbank org admin with two-step sign-in, removed afterwards
@pytest.fixture
def rival_admin(committed):
    committed.account(RIVAL_ADMIN, role="org_admin", org_id=SOUTHBANK)
    enrol(committed.conn, RIVAL_ADMIN)


# Another org's author or admin can't list, read, save, delete, move,
# preview or see the history of a case — each is a plain 404
@pytest.mark.usefixtures("rival_admin")
@pytest.mark.parametrize("rival_id", [RIVAL, RIVAL_ADMIN])
def test_other_org_cannot_see_or_edit(as_, refs, rival_id):
    case = create(as_, AUTHOR, ready_doc(refs))
    path = f"/author/cases/{case['id']}"
    rival = as_(rival_id)

    assert case["id"] not in [
        c["id"] for c in rival.get("/author/cases").json()
    ]
    for res in (
        rival.get(path),
        rival.put(path, as_save(case, title="Taken over")),
        rival.delete(path),
        rival.post(f"{path}/status", {"version": 1, "to": "in_review"}),
        rival.get(f"{path}/history"),
        rival.get(f"{path}/preview"),
    ):
        assert error_of(res) == (404, "NOT_FOUND")

    # Nothing changed, and the owning org still sees it
    after = as_(AUTHOR).get(path).json()
    assert (after["title"], after["version"]) == (case["title"], 1)
    # Internal admins see every org
    ids = [c["id"] for c in as_(ADMIN).get("/author/cases").json()]
    assert case["id"] in ids


# --- Saving ---


# A whole-document save: new rows by key, a symptom revealed by a new
# action, reorders, a label swap and a delete, all in one go
def test_save_document(as_, refs):
    case = create(as_, AUTHOR, ready_doc(refs))
    ctpa, ddimer, consult = case["actions"]
    filling = case["symptoms"][1]
    assert filling["revealedBy"] == ctpa["id"]

    doc = as_save(
        case,
        title="Sudden breathlessness (revised)",
        actions=[
            ddimer | {"label": "CTPA"},
            ctpa | {"label": "D-dimer"},
            {
                "key": "cxr",
                "kind": "investigation",
                "label": "CXR",
                "cost": 1,
                "resultTitle": "CXR",
                "resultBody": "Clear",
            },
        ],
        symptoms=[
            case["symptoms"][0],
            filling | {"revealedBy": ddimer["id"]},
            {"name": "Normal lung fields", "revealedBy": "cxr"},
        ],
    )
    res = as_(AUTHOR).put(f"/author/cases/{case['id']}", doc)
    assert res.status_code == 200, res.text
    after = res.json()
    assert after["version"] == 2
    assert [a["label"] for a in after["actions"]] == ["CTPA", "D-dimer", "CXR"]
    assert after["actions"][0]["id"] == ddimer["id"]  # same row, moved
    by_name = {s["name"]: s["revealedBy"] for s in after["symptoms"]}
    assert by_name["Filling defect"] == ddimer["id"]
    assert by_name["Normal lung fields"] == after["actions"][2]["id"]
    assert consult["id"] not in [a["id"] for a in after["actions"]]


# A save based on an old version is refused, and changes nothing
def test_stale_version(as_, refs):
    case = create(as_, AUTHOR, draft_doc(refs))
    path = f"/author/cases/{case['id']}"
    assert (
        as_(AUTHOR).put(path, as_save(case, title="First")).status_code == 200
    )
    stale = as_(ORG_ADMIN).put(path, as_save(case, title="Second"))
    assert error_of(stale) == (409, "EDIT_CONFLICT")
    assert as_(AUTHOR).get(path).json()["title"] == "First"


# Submitting, approving, sending back or recording a review for an old
# version is refused and changes nothing; so is naming no version
def test_review_actions_need_the_seen_version(as_, refs):
    case = create(as_, AUTHOR, ready_doc(refs, visibility="public"))
    case_id = case["id"]
    path = f"/author/cases/{case_id}"
    saved = as_(AUTHOR).put(path, as_save(case, title="Newer"))
    assert saved.json()["version"] == 2

    # Each write naming version 1, then none
    def refused(who, method, action, body):
        send = getattr(as_(who), method)
        stale = send(f"{path}/{action}", body | {"version": 1})
        assert error_of(stale) == (409, "EDIT_CONFLICT")
        assert error_of(send(f"{path}/{action}", body))[0] == 400

    submit = {"to": "in_review", "attestNoPatientData": True}
    refused(AUTHOR, "post", "status", submit)
    unversioned = review_body()
    del unversioned["version"]
    refused(AUTHOR, "put", "clinical-review", unversioned)
    after = as_(AUTHOR).get(path).json()
    assert (after["status"], after["reviewState"]) == ("draft", "missing")

    move(as_, AUTHOR, case_id, "in_review")
    publish = {"to": "published", "attestNoPatientData": True}
    refused(ADMIN, "post", "status", publish)
    refused(ORG_ADMIN, "post", "status", {"to": "draft", "note": "Fix it"})
    refused(ORG_ADMIN, "post", "public-consent", {"agreeLicence": True})
    after = as_(AUTHOR).get(path).json()
    assert (after["status"], after["publicConsentAt"]) == ("in_review", None)


# A draft nobody played can be deleted; then it's gone
def test_delete_draft(as_, refs):
    case = create(as_, AUTHOR, draft_doc(refs))
    path = f"/author/cases/{case['id']}"
    assert as_(AUTHOR).delete(path).status_code == 204
    assert error_of(as_(AUTHOR).get(path)) == (404, "NOT_FOUND")


# --- Review lifecycle (S12) ---


# Draft -> review -> rejected with a note -> review -> published ->
# unpublished, each step by the right person and on record
def test_review_lifecycle(as_, refs):
    case = create(as_, AUTHOR, draft_doc(refs))
    case_id = case["id"]
    path = f"/author/cases/{case_id}"

    # An incomplete case can't go to review; every gap is listed
    attested = {"version": 1, "to": "in_review", "attestNoPatientData": True}
    res = as_(AUTHOR).post(f"{path}/status", attested)
    assert error_of(res) == (422, "CASE_NOT_READY")
    assert "correctCategoryId" in problem_fields(res)

    filled = as_(AUTHOR).put(path, as_save(case, **ready_doc(refs)))
    assert filled.status_code == 200, filled.text
    # Submitting without the no-patient-information tick is refused
    bare = as_(AUTHOR).post(f"{path}/status", {"version": 2, "to": "in_review"})
    assert error_of(bare) == (400, "ATTESTATION_REQUIRED")
    move(as_, AUTHOR, case_id, "in_review")
    locked = as_(AUTHOR).put(path, as_save(as_(AUTHOR).get(path).json()))
    assert error_of(locked) == (409, "CASE_LOCKED")

    # Authors can't approve; rejecting needs a note
    approve = as_(AUTHOR).post(
        f"{path}/status", {"version": 2, "to": "published"}
    )
    assert error_of(approve) == (403, "FORBIDDEN")
    bare = as_(ORG_ADMIN).post(f"{path}/status", {"version": 2, "to": "draft"})
    assert error_of(bare) == (400, "NOTE_REQUIRED")
    move(as_, ORG_ADMIN, case_id, "draft", "Add the ECG result")

    # The org admin's queue holds it once resubmitted
    move(as_, AUTHOR, case_id, "in_review")
    queue = as_(ORG_ADMIN).get("/author/cases?status=in_review").json()
    assert [c["id"] for c in queue] == [case_id]
    published = move(as_, ORG_ADMIN, case_id, "published")
    assert published["nextStatuses"] == ["draft"]

    # Northfield players see it; players outside don't (S7)
    assert as_(STUDENT).get(f"/cases/{case_id}").status_code == 200
    assert as_(OUTSIDER).get(f"/cases/{case_id}").status_code == 404

    move(as_, ORG_ADMIN, case_id, "draft")
    assert as_(STUDENT).get(f"/cases/{case_id}").status_code == 404

    history = as_(AUTHOR).get(f"{path}/history").json()
    assert [(h["fromStatus"], h["toStatus"]) for h in history] == [
        ("draft", "in_review"),
        ("in_review", "draft"),
        ("draft", "in_review"),
        ("in_review", "published"),
        ("published", "draft"),
    ]
    assert [h["attestedNoPhi"] for h in history] == [
        True,
        False,
        True,
        True,
        False,
    ]
    assert history[1]["note"] == "Add the ECG result"
    assert history[1]["changedByName"] == "Prof. Ruth Okafor"


# Put a user in another org (None = none), with this display name
def set_user(admin_db, user_id, org_id, display_name):
    admin_db.execute(
        "update users set organization_id = %s, display_name = %s"
        " where id = %s",
        [org_id, display_name, user_id],
    )


# University staff get a label for anyone outside their university, and
# never an email; internal admins see every name
@pytest.mark.parametrize("named", [True, False])
def test_staff_names_stay_in_their_university(as_, refs, admin_db, named):
    people = admin_db.execute(
        "select id::text, organization_id, display_name, email, role"
        " from users where id = any(%s)",
        [[ADMIN, AUTHOR]],
    ).fetchall()
    before = {p["id"]: p for p in people}
    # What an internal admin should see: the name, else the email
    shown = {
        i: p["display_name"] if named else p["email"] for i, p in before.items()
    }

    case_id = create(as_, AUTHOR, ready_doc(refs))["id"]
    path = f"/author/cases/{case_id}"

    # Author on the case list, then who made each status change
    def names(viewer):
        rows = as_(viewer).get("/author/cases").json()
        author = next(r["authorName"] for r in rows if r["id"] == case_id)
        changes = as_(viewer).get(f"{path}/history").json()
        return author, [c["changedByName"] for c in changes]

    try:
        if not named:
            for i, p in before.items():
                set_user(admin_db, i, p["organization_id"], None)
        move(as_, AUTHOR, case_id, "in_review")
        move(as_, ADMIN, case_id, "draft", "Add the ECG result")
        everyone = (shown[AUTHOR], [shown[AUTHOR], shown[ADMIN]])
        assert names(ADMIN) == everyone
        assert names(ORG_ADMIN) == (
            shown[AUTHOR],
            [shown[AUTHOR], "Internal reviewer"],
        )

        # The author moves to another university
        set_user(
            admin_db,
            AUTHOR,
            SOUTHBANK,
            before[AUTHOR]["display_name"] if named else None,
        )
        assert names(ADMIN) == everyone
        assert names(ORG_ADMIN) == (
            "Former staff",
            ["Former staff", "Internal reviewer"],
        )

        # The author leaves for no university at all
        admin_db.execute(
            "update users set organization_id = null, role = 'player'"
            " where id = %s",
            [AUTHOR],
        )
        assert names(ORG_ADMIN) == (
            "Former staff",
            ["Former staff", "Internal reviewer"],
        )

        # A deleted account keeps no name (the client says so)
        admin_db.execute(
            "update cases set created_by = null where id = %s", [case_id]
        )
        admin_db.execute(
            "update case_status_changes set changed_by = null"
            " where case_id = %s",
            [case_id],
        )
        assert names(ORG_ADMIN) == (None, [None, None])
    finally:
        for i, p in before.items():
            set_user(admin_db, i, p["organization_id"], p["display_name"])
            admin_db.execute(
                "update users set role = %s where id = %s", [p["role"], i]
            )


# A university's public case needs its org admin's approval (H4),
# then an internal admin publishes it; unpublishing clears approval
def test_public_needs_consent_then_internal_admin(as_, refs):
    case = create(as_, AUTHOR, ready_doc(refs, visibility="public"))
    path = f"/author/cases/{case['id']}"
    publish = {"version": 1, "to": "published", "attestNoPatientData": True}
    agree = {"version": 1, "agreeLicence": True}
    move(as_, AUTHOR, case["id"], "in_review")

    waiting = as_(ADMIN).get(path).json()
    assert waiting["publicConsentAt"] is None
    assert "published" not in waiting["nextStatuses"]
    assert waiting["canGivePublicConsent"] is False
    assert as_(ORG_ADMIN).get(path).json()["canGivePublicConsent"] is True
    res = as_(ADMIN).post(f"{path}/status", publish)
    assert error_of(res) == (409, "PUBLIC_CONSENT_REQUIRED")

    for who in (AUTHOR, ADMIN):
        res = as_(who).post(f"{path}/public-consent", agree)
        assert error_of(res) == (403, "FORBIDDEN")
    res = as_(ORG_ADMIN).post(f"{path}/public-consent", {"version": 1})
    assert error_of(res) == (400, "LICENCE_REQUIRED")
    res = as_(ORG_ADMIN).post(f"{path}/public-consent", agree)
    assert res.status_code == 200, res.text
    assert res.json()["publicConsentAt"] is not None
    assert res.json()["canGivePublicConsent"] is False
    res = as_(ORG_ADMIN).post(f"{path}/public-consent", agree)
    assert error_of(res) == (409, "CONSENT_EXISTS")

    res = as_(ORG_ADMIN).post(f"{path}/status", publish)
    assert error_of(res) == (403, "PUBLIC_NEEDS_ADMIN")
    move(as_, ADMIN, case["id"], "published")
    assert as_(OUTSIDER).get(f"/cases/{case['id']}").status_code == 200
    assert move(as_, ORG_ADMIN, case["id"], "draft")["publicConsentAt"] is None


# An org-only case needs no public approval
def test_org_case_needs_no_consent(as_, refs):
    case = create(as_, AUTHOR, ready_doc(refs))
    path = f"/author/cases/{case['id']}"
    move(as_, AUTHOR, case["id"], "in_review")
    agree = {"version": 1, "agreeLicence": True}
    res = as_(ORG_ADMIN).post(f"{path}/public-consent", agree)
    assert error_of(res) == (409, "CONSENT_NOT_NEEDED")


# Our own team's public cases go live without university approval
def test_internal_public_case_needs_no_consent(as_, refs):
    case = create(as_, ADMIN, ready_doc(refs, visibility="public"))
    move(as_, ADMIN, case["id"], "in_review")
    assert move(as_, ADMIN, case["id"], "published")["status"] == "published"


# The preview shows every result and the answer
def test_preview(as_, refs):
    case = create(as_, AUTHOR, ready_doc(refs))
    preview = as_(ORG_ADMIN).get(f"/author/cases/{case['id']}/preview")
    body = preview.json()
    assert (body["status"], body["version"]) == ("draft", 1)
    assert body["actions"][0]["resultBody"] == "Clot"
    assert body["correctCategory"]["id"] == refs["answer"]
    assert body["discipline"]["slug"] == "internal-medicine"


# --- Played cases ---


# Once played, a case takes text edits but nothing that would change
# a past attempt, and it can't be deleted
def test_played_case_lock(as_, refs, admin_db):
    case = create(as_, AUTHOR, ready_doc(refs))
    case_id = case["id"]
    path = f"/author/cases/{case_id}"
    move(as_, AUTHOR, case_id, "in_review")
    move(as_, ORG_ADMIN, case_id, "published")
    admin_db.execute(
        """
        insert into player_sessions (
          user_id, case_id, moves_remaining, starting_points,
          points_remaining
        ) values (%s, %s, 10, 1000, 1000)
        """,
        [STUDENT, case_id],
    )
    case = move(as_, ORG_ADMIN, case_id, "draft")
    assert case["hasAttempts"] is True

    actions = case["actions"]
    costlier = as_save(
        case, actions=[actions[0], actions[1] | {"cost": 2}, actions[2]]
    )
    res = as_(AUTHOR).put(path, costlier)
    assert error_of(res) == (409, "CASE_HAS_ATTEMPTS")
    assert problem_fields(res) == ["actions[1].cost"]

    reworded = as_save(
        case,
        title="Sudden breathlessness, reworded",
        actions=[actions[0] | {"resultBody": "Saddle embolus"}, *actions[1:]],
    )
    assert as_(AUTHOR).put(path, reworded).status_code == 200
    assert error_of(as_(AUTHOR).delete(path)) == (409, "CASE_HAS_ATTEMPTS")


# --- Clinical review (H6) ---


# Publishing needs a review; staff record it, players and other orgs
# can't, bad dates are refused, and players then see the credit line
def test_clinical_review_required_to_publish(as_, refs):
    case = create(as_, AUTHOR, ready_doc(refs))
    case_id = case["id"]
    path = f"/author/cases/{case_id}"
    assert case["reviewState"] == "missing"
    assert case["canRecordReview"] is True
    url = f"{path}/clinical-review"
    tomorrow = today() + timedelta(days=1)
    assert error_of(as_(AUTHOR).put(url, review_body(tomorrow))) == (
        400,
        "REVIEW_DATE_FUTURE",
    )
    blank = review_body(reviewerName="  ")
    assert error_of(as_(AUTHOR).put(url, blank))[0] == 400
    long = review_body(reviewerCredentials="x" * 121)
    assert error_of(as_(AUTHOR).put(url, long))[0] == 400
    assert error_of(as_(STUDENT).put(url, review_body())) == (
        403,
        "FORBIDDEN",
    )
    assert error_of(as_(RIVAL).put(url, review_body())) == (404, "NOT_FOUND")

    move(as_, AUTHOR, case_id, "in_review")
    publish = {"version": 1, "to": "published", "attestNoPatientData": True}
    res = as_(ORG_ADMIN).post(f"{path}/status", publish)
    assert error_of(res) == (409, "CLINICAL_REVIEW_REQUIRED")

    # Once submitted, only an admin records it
    res = as_(AUTHOR).put(url, review_body())
    assert error_of(res) == (403, "REVIEW_LOCKED")
    reviewed = review(as_, ORG_ADMIN, case_id)
    assert reviewed["clinicalReviewerName"] == "Dr Ada Reviewer"
    assert reviewed["clinicalReviewedOn"] == today().isoformat()
    assert reviewed["reviewState"] == "current"
    assert reviewed["status"] == "in_review"
    res = as_(ORG_ADMIN).post(f"{path}/status", publish)
    assert res.status_code == 200, res.text

    # Players see the university and the reviewer, never the author
    brief = as_(STUDENT).get(f"/cases/{case_id}").json()
    assert brief["organizationName"] == case["organization"]["name"]
    assert brief["clinicalReviewerName"] == "Dr Ada Reviewer"
    assert brief["clinicalReviewerCredentials"] == "MBBS, MRCP"
    assert brief["clinicalReviewedOn"] == today().isoformat()
    assert "authorName" not in brief


# A review dated before the last content change doesn't count; a save
# that changes nothing leaves the content date alone
def test_review_must_postdate_last_edit(as_, refs, admin_db):
    case = create(as_, AUTHOR, ready_doc(refs))
    case_id = case["id"]
    path = f"/author/cases/{case_id}"
    week_ago = today() - timedelta(days=7)
    res = as_(AUTHOR).put(f"{path}/clinical-review", review_body(week_ago))
    assert error_of(res) == (409, "REVIEW_BEFORE_EDIT")

    admin_db.execute(
        "update cases set content_changed_at = now() - interval '10 days'"
        " where id = %s",
        [case_id],
    )
    review(as_, AUTHOR, case_id, on=week_ago)
    unchanged = as_(AUTHOR).put(path, as_save(as_(AUTHOR).get(path).json()))
    assert unchanged.status_code == 200, unchanged.text
    before = unchanged.json()["contentChangedAt"]
    assert datetime.fromisoformat(before).date() < week_ago

    edited = as_(AUTHOR).put(
        path, as_save(unchanged.json(), title="Breathless after surgery")
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["contentChangedAt"] > before
    move(as_, AUTHOR, case_id, "in_review")
    res = as_(ORG_ADMIN).post(
        f"{path}/status",
        {
            "version": edited.json()["version"],
            "to": "published",
            "attestNoPatientData": True,
        },
    )
    assert error_of(res) == (409, "REVIEW_BEFORE_EDIT")


# Any content change voids the review, even on the day it was made; a
# save that changes nothing keeps it, and a new review restores it
def test_same_day_edit_voids_review(as_, refs):
    case = create(as_, AUTHOR, ready_doc(refs))
    case_id = case["id"]
    path = f"/author/cases/{case_id}"
    review(as_, AUTHOR, case_id)
    same = as_(AUTHOR).put(path, as_save(as_(AUTHOR).get(path).json()))
    assert same.status_code == 200, same.text
    assert same.json()["reviewState"] == "current"

    # Only a child list changes, not the case's own fields
    history = same.json()["history"]
    history[0]["body"] += " Worse overnight."
    edited = as_(AUTHOR).put(path, as_save(same.json(), history=history))
    assert edited.status_code == 200, edited.text
    assert edited.json()["reviewState"] == "outdated"
    rows = as_(AUTHOR).get("/author/cases").json()
    (row,) = [r for r in rows if r["id"] == case_id]
    assert row["reviewState"] == "outdated"
    preview = as_(AUTHOR).get(f"{path}/preview").json()
    assert preview["reviewState"] == "outdated"

    move(as_, AUTHOR, case_id, "in_review")
    publish = {
        "version": edited.json()["version"],
        "to": "published",
        "attestNoPatientData": True,
    }
    res = as_(ORG_ADMIN).post(f"{path}/status", publish)
    assert error_of(res) == (409, "REVIEW_BEFORE_EDIT")
    assert review(as_, ORG_ADMIN, case_id)["reviewState"] == "current"
    res = as_(ORG_ADMIN).post(f"{path}/status", publish)
    assert res.status_code == 200, res.text


# An overdue review is flagged but the case stays live; re-reviewing
# it clears the flag without unpublishing (decision 26)
def test_overdue_review_flag_and_re_review(as_, refs, admin_db):
    case = create(as_, AUTHOR, ready_doc(refs))
    case_id = case["id"]
    move(as_, AUTHOR, case_id, "in_review")
    move(as_, ORG_ADMIN, case_id, "published")
    # Bypass the trigger: an overdue date can only arise with time
    admin_db.execute("set session_replication_role = replica")
    try:
        admin_db.execute(
            "update cases set clinical_reviewed_on = %s where id = %s",
            [today() - timedelta(days=800), case_id],
        )
    finally:
        admin_db.execute("set session_replication_role = default")

    rows = as_(ORG_ADMIN).get("/author/cases").json()
    (row,) = [r for r in rows if r["id"] == case_id]
    assert row["reviewState"] == "overdue"
    assert row["status"] == "published"
    assert as_(STUDENT).get(f"/cases/{case_id}").status_code == 200

    renewed = review(as_, ORG_ADMIN, case_id)
    assert renewed["reviewState"] == "current"
    assert renewed["status"] == "published"


# A live case whose reviewed version is unknown (reviewed before the
# version was stored) stays live, and a new review clears the flag
def test_unknown_review_version_re_review(as_, refs, admin_db):
    case_id = create(as_, AUTHOR, ready_doc(refs))["id"]
    move(as_, AUTHOR, case_id, "in_review")
    move(as_, ORG_ADMIN, case_id, "published")
    # Bypass the trigger: only the migration leaves it unknown
    admin_db.execute("set session_replication_role = replica")
    try:
        admin_db.execute(
            "update cases set clinical_reviewed_version = null where id = %s",
            [case_id],
        )
    finally:
        admin_db.execute("set session_replication_role = default")
    path = f"/author/cases/{case_id}"
    assert as_(ORG_ADMIN).get(path).json()["reviewState"] == "outdated"
    assert as_(STUDENT).get(f"/cases/{case_id}").status_code == 200

    renewed = review(as_, ORG_ADMIN, case_id)
    assert renewed["reviewState"] == "current"
    assert renewed["status"] == "published"


# An author's recorded review is frozen once they submit the case,
# and again after publishing; the university admin can still change it
def test_author_cannot_change_review_after_submit(as_, refs):
    case = create(as_, AUTHOR, ready_doc(refs))
    case_id = case["id"]
    path = f"/author/cases/{case_id}"
    url = f"{path}/clinical-review"
    review(as_, AUTHOR, case_id)
    other = review_body(reviewerName="Dr Other")

    move(as_, AUTHOR, case_id, "in_review")
    assert error_of(as_(AUTHOR).put(url, other)) == (403, "REVIEW_LOCKED")
    assert as_(AUTHOR).get(path).json()["canRecordReview"] is False
    assert as_(ORG_ADMIN).get(path).json()["canRecordReview"] is True

    move(as_, ORG_ADMIN, case_id, "published")
    assert error_of(as_(AUTHOR).put(url, other)) == (403, "REVIEW_LOCKED")
    renewed = as_(ORG_ADMIN).put(url, other)
    assert renewed.status_code == 200, renewed.text
    assert renewed.json()["clinicalReviewerName"] == "Dr Other"


# Staff list rows carry the review state and due date
def test_list_shows_review_state(as_, refs):
    case = create(as_, AUTHOR, ready_doc(refs))
    review(as_, AUTHOR, case["id"])
    rows = as_(AUTHOR).get("/author/cases").json()
    (row,) = [r for r in rows if r["id"] == case["id"]]
    assert row["reviewState"] == "current"
    assert row["clinicalReviewedOn"] == today().isoformat()
    assert row["reviewDueOn"] is not None
