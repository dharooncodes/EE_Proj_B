# Author:      Wajid Ali Saleem Chaudhry
# Description: Case lifecycle draft -> in_review -> published (S12).
#              Decides whether a status change or a university's
#              public-share consent (H4) is allowed; publishing also
#              needs a current clinical review (H6).

from datetime import datetime
from types import MappingProxyType

from app.domain.clinical_review import check_publishable_review
from app.domain.errors import DomainError
from app.domain.models import Actor, CaseForReview, StatusChange

# Every allowed change and which org-scoped roles may make it. Internal
# admins may make any of these on any org's case; nothing else exists.
TRANSITIONS = MappingProxyType(
    {
        ("draft", "in_review"): ("author", "org_admin"),  # submit
        ("in_review", "draft"): ("org_admin",),  # reject
        ("in_review", "published"): ("org_admin",),  # approve
        ("published", "draft"): ("org_admin",),  # unpublish to edit
    }
)

# Moving into these needs the "no identifiable patient information"
# confirmation (compliance C3); it is stored on the audit row
NEEDS_ATTESTATION = frozenset({"in_review", "published"})


# Raise unless this actor may move this case along this transition
def _assert_allowed(
    case: CaseForReview, key: tuple[str, str], actor: Actor
) -> None:
    if actor.role == "admin":
        return
    if actor.organization_id != case.organization_id:
        raise DomainError("FORBIDDEN", "Case belongs to another org")
    if actor.role not in TRANSITIONS[key]:
        raise DomainError("FORBIDDEN", "Role may not make this change")
    # A university may approve its own cases, not the shared library's
    if key == ("in_review", "published") and case.visibility == "public":
        raise DomainError(
            "PUBLIC_NEEDS_ADMIN",
            "Only an internal admin can publish to the public library",
        )


# New status plus audit row, or a DomainError if the change is refused.
# attested = the actor confirmed the case has no patient information.
def transition_case_status(
    case: CaseForReview,
    next_status: str,
    actor: Actor,
    now: datetime,
    attested: bool = False,
) -> tuple[str, StatusChange]:
    key = (case.status, next_status)
    if key not in TRANSITIONS:
        raise DomainError(
            "INVALID_TRANSITION", f"Cannot go {case.status}>{next_status}"
        )
    _assert_allowed(case, key, actor)
    if (
        next_status == "published"
        and needs_public_consent(case.visibility, case.internal_org)
        and not case.public_consent
    ):
        raise DomainError(
            "PUBLIC_CONSENT_REQUIRED",
            "The university's admin must approve public sharing first",
        )
    if next_status == "published" and not case.correct_category_id:
        raise DomainError("MISSING_ANSWER", "Set the correct answer first")
    if next_status == "published":
        check_publishable_review(case, now.date())
    if next_status in NEEDS_ATTESTATION and not attested:
        raise DomainError(
            "ATTESTATION_REQUIRED",
            "Confirm the case contains no identifiable patient information",
        )
    change = StatusChange(
        case_id=case.id,
        from_status=case.status,
        to_status=next_status,
        changed_by=actor.id,
        changed_at=now,
        attested_no_phi=attested,
    )
    return next_status, change


# --- Public-share consent (compliance H4) ---


# True when going public needs the owning university's approval;
# cases from our own internal org need none
def needs_public_consent(visibility: str, internal_org: bool) -> bool:
    return visibility == "public" and not internal_org


# Raise unless this actor may approve this case for the public
# library: the owning org's admin, while the case is in review
def assert_can_give_public_consent(case: CaseForReview, actor: Actor) -> None:
    if actor.role != "org_admin":
        raise DomainError(
            "FORBIDDEN", "Only the university's admin can approve this"
        )
    if actor.organization_id != case.organization_id:
        raise DomainError("FORBIDDEN", "Case belongs to another org")
    if not needs_public_consent(case.visibility, case.internal_org):
        raise DomainError(
            "CONSENT_NOT_NEEDED", "Only a university's public case needs it"
        )
    if case.status != "in_review":
        raise DomainError(
            "CASE_NOT_IN_REVIEW", "Approve the case while it is in review"
        )
    if case.public_consent:
        raise DomainError("CONSENT_EXISTS", "Already approved for public")
