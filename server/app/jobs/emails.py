# Author:      Wajid Ali Saleem Chaudhry
# Description: Text of the retention warning email (S21). Plain and
#              calm on purpose: a date, how to keep the account, the
#              site as plain text (no tracking link), no password asks.

import re
from datetime import datetime

# Same set the API refuses in names (member_schemas.SINGLE_LINE)
CONTROL_CHARS = re.compile(
    r"[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]"
)


# "4 December 2026" (no leading zero, month spelled out)
def format_date(moment: datetime) -> str:
    return f"{moment.day} {moment:%B %Y}"


# "1 year", "3 years", or in days when not a whole number of years
def format_period(days: int) -> str:
    years, rest = divmod(days, 365)
    if rest:
        return f"{days} days"
    return "1 year" if years == 1 else f"{years} years"


# Subject and body warning that the account will be deleted on
# `deletion`, being unused for `idle_days`; name may be None (no
# display name set)
def warning_email(
    name: str | None, deletion: datetime, site_url: str, idle_days: int
) -> tuple[str, str]:
    date = format_date(deletion)
    period = format_period(idle_days)
    subject = f"Your Diagnosis Unknown account will be deleted on {date}"
    # Names saved before M14 may still hold control characters
    name = CONTROL_CHARS.sub("", name or "").strip()
    greeting = f"Hello {name}," if name else "Hello,"
    body = f"""{greeting}

You haven't used your Diagnosis Unknown account for a long time. To
protect your data, we delete accounts that haven't been used for
{period}.

Your account will be deleted on {date}.

To keep it, sign in any time before then. You can find the site at:
{site_url}

When an account is deleted, we remove your profile, your case attempts
and scores, your notes and your organisation membership. Cases you
wrote stay on the platform, shown as written by "Deleted user".

If you'd rather delete your account now, sign in and choose "Delete
account" on your Profile page.

We will never ask for your password by email.

Diagnosis Unknown
"""
    return subject, body
