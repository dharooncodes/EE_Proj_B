# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for who handles a case problem report and
#              the open/resolved moves (compliance H5).

import pytest

from app.domain.models import Actor
from app.domain.reports import assert_can_move, handles_report
from tests.domain.helpers import raises_domain

UNI = "org-uni"
OTHER = "org-other"


# A user with role in org
def user(role, org=UNI):
    return Actor(id="u-1", role=role, organization_id=org)


@pytest.mark.parametrize(
    ("role", "org", "visibility", "internal", "expected"),
    [
        # The owning university's org admin, whatever the visibility
        ("org_admin", UNI, "org", False, True),
        ("org_admin", UNI, "public", False, True),
        # Another university's org admin, even on a public case
        ("org_admin", OTHER, "public", False, False),
        # Internal admins: public cases and the internal org's own
        ("admin", None, "public", False, True),
        ("admin", None, "org", True, True),
        ("admin", None, "org", False, False),
        # Never authors or players
        ("author", UNI, "public", False, False),
        ("player", UNI, "org", False, False),
    ],
)
def test_handles_report(role, org, visibility, internal, expected):
    assert handles_report(user(role, org), UNI, visibility, internal) is (
        expected
    )


def test_resolve_and_reopen_are_allowed():
    assert_can_move("open", "resolved")
    assert_can_move("resolved", "open")


@pytest.mark.parametrize(
    ("status", "code"),
    [("open", "REPORT_ALREADY_OPEN"), ("resolved", "REPORT_ALREADY_RESOLVED")],
)
def test_same_status_is_refused(status, code):
    with raises_domain(code):
        assert_can_move(status, status)
