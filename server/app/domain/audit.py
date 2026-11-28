# Author:      Wajid Ali Saleem Chaudhry
# Description: What an audit row says about an action (compliance H3):
#              which case fields and rows a save changed, and which
#              role changes are worth logging. Names and counts only,
#              never the values themselves (decision 15).

from collections.abc import Sequence
from dataclasses import fields

from app.domain.models import CaseDocument, RoleChange

# Child lists of a case document, as named in audit summaries
LISTS = ("history", "vitals", "timeline", "actions", "symptoms")

# The case's own fields, in document order
CASE_FIELDS = tuple(f.name for f in fields(CaseDocument) if f.name not in LISTS)


# snake_case -> camelCase, matching the API's field names
def _camel(name: str) -> str:
    head, *rest = name.split("_")
    return head + "".join(part.title() for part in rest)


# A row's stored content, ignoring its id and new-row key
def _content(row) -> tuple:
    return tuple(
        getattr(row, f.name) for f in fields(row) if f.name not in ("id", "key")
    )


# Added, changed (content or place) and removed rows of one list
def _list_counts(stored: Sequence, incoming: Sequence) -> dict[str, int]:
    before = {
        str(row.id): (index, _content(row)) for index, row in enumerate(stored)
    }
    added = changed = 0
    kept = set()
    for index, row in enumerate(incoming):
        if row.id is None:
            added += 1
            continue
        kept.add(str(row.id))
        if before.get(str(row.id)) != (index, _content(row)):
            changed += 1
    return {
        "added": added,
        "changed": changed,
        "removed": len(set(before) - kept),
    }


# Summary of one save: changed field names, per-list counts for lists
# that changed, and the version the save produced
def case_save_summary(
    stored: CaseDocument, incoming: CaseDocument, version: int
) -> dict:
    changed_fields = [
        _camel(name)
        for name in CASE_FIELDS
        if getattr(stored, name) != getattr(incoming, name)
    ]
    sections = {}
    for name in LISTS:
        counts = _list_counts(getattr(stored, name), getattr(incoming, name))
        if any(counts.values()):
            sections[name] = counts
    return {"fields": changed_fields, "sections": sections, "version": version}


# Row counts of a new case's lists
def case_create_summary(doc: CaseDocument) -> dict:
    return {
        "sections": {name: len(getattr(doc, name)) for name in LISTS},
        "version": 1,
    }


# Summary of a role change made by someone else, or None when the user
# changed their own membership (joining or leaving by code), which is
# not an admin action
def role_change_summary(change: RoleChange) -> dict | None:
    if change.changed_by == change.user_id:
        return None
    return {
        "fromRole": change.from_role,
        "toRole": change.to_role,
        "fromOrgId": str(change.from_org_id) if change.from_org_id else None,
        "toOrgId": str(change.to_org_id) if change.to_org_id else None,
        "reason": change.reason,
    }
