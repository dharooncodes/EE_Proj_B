# Author:      Wajid Ali Saleem Chaudhry
# Description: Writes and reads of audit_events (compliance H3). Rows
#              are written inside the transaction of the action they
#              describe, so a rolled-back action leaves no audit row.

from uuid import UUID

from psycopg import Connection
from psycopg.types.json import Jsonb

from app.db.users import USER_NAME


# Append one audit row for an action by actor
def record(
    conn: Connection,
    actor_id: UUID | None,
    action: str,
    target_type: str,
    target_id: UUID | None,
    org_id: UUID | None,
    summary: dict,
) -> None:
    conn.execute(
        """
        insert into audit_events (
          actor_id, action, target_type, target_id, organization_id,
          summary
        ) values (%s, %s, %s, %s, %s, %s)
        """,
        [actor_id, action, target_type, target_id, org_id, Jsonb(summary)],
    )


# A page of audit rows, newest first, optionally only one action group
# (the part before the dot, e.g. "case") and one org; plus the total.
# Actor and org are null once deleted (org.delete keeps its name).
def list_events(
    conn: Connection,
    group: str | None,
    org_id: UUID | None,
    limit: int,
    offset: int,
) -> tuple[list[dict], int]:
    where = """
        where (%(group)s::text is null
               or split_part(e.action, '.', 1) = %(group)s)
          and (%(org_id)s::uuid is null
               or e.organization_id = %(org_id)s)
    """
    params = {
        "group": group,
        "org_id": org_id,
        "limit": limit,
        "offset": offset,
    }
    rows = conn.execute(
        f"""
        select e.id, e.action, e.target_type, e.target_id, e.summary,
               e.occurred_at,
               case when u.id is null then null else
                 json_build_object('id', u.id, 'name', {USER_NAME})
               end as actor,
               case when o.id is null then null else
                 json_build_object('id', o.id, 'name', o.name)
               end as organization
          from audit_events e
          left join users u on u.id = e.actor_id
          left join organizations o on o.id = e.organization_id
          {where}
         order by e.occurred_at desc, e.id
         limit %(limit)s offset %(offset)s
        """,
        params,
    ).fetchall()
    total = conn.execute(
        f"select count(*)::int as n from audit_events e {where}", params
    ).fetchone()["n"]
    return rows, total
