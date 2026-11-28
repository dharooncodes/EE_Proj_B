# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for the case lifecycle draft -> in_review ->
#              published, who may move a case, and its audit row (S12).

from dataclasses import replace
from datetime import UTC, datetime

import pytest

from app.domain.case_status import transition_case_status
from app.domain.models import Actor, CaseForReview, StatusChange
from tests.domain.helpers import raises_domain

NOW = datetime(2026, 10, 19, 12, tzinfo=UTC)
UNI = "org-uni"


# A university-owned, org-only case in the given status
def case(status, **overrides):
    row = CaseForReview(
        id="case-1",
        organization_id=UNI,
        status=status,
        visibility="org",
        correct_category_id="cat-adr",
    )
    return replace(row, **overrides)


# Someone with this role, in the university unless told otherwise
def actor(role, organization_id=UNI):
    return Actor(id=f"user-{role}", role=role, organization_id=organization_id)


ADMIN = actor("admin", "org-internal")
ORG_ADMIN = actor("org_admin")
AUTHOR = actor("author")
PLAYER = actor("player")

# --- Allowed ---


# The case's own author / org admin may make these changes
@pytest.mark.parametrize(
    ("before", "after", "who"),
    [
        ("draft", "in_review", AUTHOR),
        ("draft", "in_review", ORG_ADMIN),
        ("in_review", "draft", ORG_ADMIN),
        ("in_review", "published", ORG_ADMIN),
        ("published", "draft", ORG_ADMIN),
    ],
)
def test_allowed_for_own_org(before, after, who):
    status, _ = transition_case_status(
        case(before), after, who, NOW, attested=True
    )
    assert status == after


# An internal admin may make every change on any org's case
@pytest.mark.parametrize(
    ("before", "after"),
    [
        ("draft", "in_review"),
        ("in_review", "draft"),
        ("in_review", "published"),
        ("published", "draft"),
    ],
)
def test_allowed_for_internal_admin(before, after):
    status, _ = transition_case_status(
        case(before), after, ADMIN, NOW, attested=True
    )
    assert status == after


# Only an internal admin publishes to the public library
def test_admin_publishes_public_case():
    row = case("in_review", visibility="public")
    status, _ = transition_case_status(
        row, "published", ADMIN, NOW, attested=True
    )
    assert status == "published"


# The audit row says who changed what, and when
def test_returns_audit_row():
    _, change = transition_case_status(
        case("draft"), "in_review", AUTHOR, NOW, attested=True
    )
    assert change == StatusChange(
        case_id="case-1",
        from_status="draft",
        to_status="in_review",
        changed_by="user-author",
        changed_at=NOW,
        attested_no_phi=True,
    )


# Sending back or unpublishing needs no attestation and records none
@pytest.mark.parametrize("before", ["in_review", "published"])
def test_back_to_draft_needs_no_attestation(before):
    _, change = transition_case_status(case(before), "draft", ORG_ADMIN, NOW)
    assert change.attested_no_phi is False


# --- Refused ---


# Skipping review, no-op changes and unknown statuses are never allowed
@pytest.mark.parametrize(
    ("before", "after"),
    [
        ("draft", "published"),
        ("published", "in_review"),
        ("draft", "draft"),
        ("published", "published"),
        ("draft", "archived"),
    ],
)
def test_invalid_transitions(before, after):
    with raises_domain("INVALID_TRANSITION"):
        transition_case_status(case(before), after, ADMIN, NOW)


# Authors can only submit
@pytest.mark.parametrize(
    ("before", "after"),
    [
        ("in_review", "draft"),
        ("in_review", "published"),
        ("published", "draft"),
    ],
)
def test_author_cannot_review(before, after):
    with raises_domain("FORBIDDEN"):
        transition_case_status(case(before), after, AUTHOR, NOW)


# Players never change a status
def test_player_cannot_change_status():
    with raises_domain("FORBIDDEN"):
        transition_case_status(case("draft"), "in_review", PLAYER, NOW)


# Org-scoped roles stay out of other orgs' cases
@pytest.mark.parametrize("who", [ORG_ADMIN, AUTHOR])
def test_other_org_forbidden(who):
    other = case("draft", organization_id="org-other")
    with raises_domain("FORBIDDEN"):
        transition_case_status(other, "in_review", who, NOW)


# A university admin cannot publish to the public library
def test_public_needs_internal_admin():
    row = case("in_review", visibility="public")
    with raises_domain("PUBLIC_NEEDS_ADMIN"):
        transition_case_status(row, "published", ORG_ADMIN, NOW)


# A case needs an answer before it goes live
def test_missing_answer_blocks_publish():
    row = case("in_review", correct_category_id=None)
    with raises_domain("MISSING_ANSWER"):
        transition_case_status(row, "published", ADMIN, NOW)


# Submitting or publishing without the patient-information confirmation
@pytest.mark.parametrize(
    ("before", "after"),
    [("draft", "in_review"), ("in_review", "published")],
)
def test_attestation_required(before, after):
    with raises_domain("ATTESTATION_REQUIRED"):
        transition_case_status(case(before), after, ADMIN, NOW)
