# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for the case lifecycle draft -> in_review ->
#              published, who may move a case, its audit row (S12)
#              and the university's public-share consent (H4).

from dataclasses import replace
from datetime import UTC, date, datetime

import pytest

from app.domain.case_status import (
    assert_can_give_public_consent,
    needs_public_consent,
    transition_case_status,
)
from app.domain.models import Actor, CaseForReview, StatusChange
from tests.domain.helpers import raises_domain

NOW = datetime(2026, 10, 19, 12, tzinfo=UTC)
UNI = "org-uni"


# A university-owned, org-only, clinically reviewed case in the given
# status
def case(status, **overrides):
    row = CaseForReview(
        id="case-1",
        organization_id=UNI,
        status=status,
        visibility="org",
        correct_category_id="cat-adr",
        clinical_reviewed_on=date(2026, 10, 1),  # current, after edits
        content_changed_on=date(2026, 9, 30),
        clinical_reviewed_version=1,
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


# Only an internal admin publishes to the public library, once the
# university has approved it
def test_admin_publishes_public_case():
    row = case("in_review", visibility="public", public_consent=True)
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


# --- Public-share consent (H4) ---


# Without the university's approval even an internal admin can't
# publish its case to the public library
def test_public_publish_needs_consent():
    row = case("in_review", visibility="public")
    with raises_domain("PUBLIC_CONSENT_REQUIRED"):
        transition_case_status(row, "published", ADMIN, NOW, attested=True)


# Our own team's public cases need no university approval
def test_internal_case_needs_no_consent():
    row = case(
        "in_review",
        visibility="public",
        organization_id="org-internal",
        internal_org=True,
    )
    status, _ = transition_case_status(
        row, "published", ADMIN, NOW, attested=True
    )
    assert status == "published"


# Only a university's public case needs approval
@pytest.mark.parametrize(
    ("overrides", "needed"),
    [
        ({"visibility": "public"}, True),
        ({"visibility": "org"}, False),
        ({"visibility": "public", "internal_org": True}, False),
    ],
)
def test_needs_public_consent(overrides, needed):
    row = case("in_review", **overrides)
    assert needs_public_consent(row.visibility, row.internal_org) is needed


# The university's own admin approves its in-review public case
def test_org_admin_may_consent():
    row = case("in_review", visibility="public")
    assert assert_can_give_public_consent(row, ORG_ADMIN) is None


# Authors, players and internal admins can't consent for a university
@pytest.mark.parametrize("who", [AUTHOR, PLAYER, ADMIN])
def test_only_org_admin_consents(who):
    row = case("in_review", visibility="public")
    with raises_domain("FORBIDDEN"):
        assert_can_give_public_consent(row, who)


# Another university's admin can't consent for this one
def test_other_org_admin_cannot_consent():
    row = case("in_review", visibility="public")
    other = actor("org_admin", "org-other")
    with raises_domain("FORBIDDEN"):
        assert_can_give_public_consent(row, other)


# Refused when there is nothing to approve, or not yet / already done
@pytest.mark.parametrize(
    ("row", "code"),
    [
        (case("in_review"), "CONSENT_NOT_NEEDED"),
        (
            case("in_review", visibility="public", internal_org=True),
            "CONSENT_NOT_NEEDED",
        ),
        (case("draft", visibility="public"), "CASE_NOT_IN_REVIEW"),
        (case("published", visibility="public"), "CASE_NOT_IN_REVIEW"),
        (
            case("in_review", visibility="public", public_consent=True),
            "CONSENT_EXISTS",
        ),
    ],
)
def test_consent_refused(row, code):
    with raises_domain(code):
        assert_can_give_public_consent(row, ORG_ADMIN)


# --- Clinical review (H6) ---


# Publishing needs a review that covers the content and isn't overdue
@pytest.mark.parametrize(
    ("overrides", "code"),
    [
        ({"clinical_reviewed_on": None}, "CLINICAL_REVIEW_REQUIRED"),
        ({"content_changed_on": date(2026, 10, 2)}, "REVIEW_BEFORE_EDIT"),
        ({"content_version": 2}, "REVIEW_BEFORE_EDIT"),
        ({"clinical_reviewed_version": None}, "REVIEW_BEFORE_EDIT"),
        (
            {
                "clinical_reviewed_on": date(2024, 10, 19),
                "content_changed_on": date(2024, 10, 1),
            },
            "REVIEW_OVERDUE",
        ),
    ],
)
def test_publish_needs_current_review(overrides, code):
    with raises_domain(code):
        transition_case_status(
            case("in_review", **overrides),
            "published",
            ORG_ADMIN,
            NOW,
            attested=True,
        )


# A review on the day of the last edit, and one a day short of
# 24 months old, both still publish
@pytest.mark.parametrize("reviewed_on", [date(2026, 9, 30), date(2024, 10, 20)])
def test_publish_with_edge_review_dates(reviewed_on):
    status, _ = transition_case_status(
        case(
            "in_review",
            clinical_reviewed_on=reviewed_on,
            content_changed_on=min(reviewed_on, date(2026, 9, 30)),
        ),
        "published",
        ORG_ADMIN,
        NOW,
        attested=True,
    )
    assert status == "published"


# Submitting and sending back never need a review
@pytest.mark.parametrize(
    ("before", "after", "who"),
    [("draft", "in_review", AUTHOR), ("in_review", "draft", ORG_ADMIN)],
)
def test_review_only_needed_to_publish(before, after, who):
    status, _ = transition_case_status(
        case(before, clinical_reviewed_on=None),
        after,
        who,
        NOW,
        attested=True,
    )
    assert status == after
