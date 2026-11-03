# Author:      Wajid Ali Saleem Chaudhry
# Description: Text of the retention warning email (S21). Plain and
#              calm on purpose: a date, how to keep the account, the
#              site as plain text (no tracking link), no password asks.

from datetime import datetime


# "4 December 2026" (no leading zero, month spelled out)
def format_date(moment: datetime) -> str:
    return f"{moment.day} {moment:%B %Y}"


# Subject and body warning that the account will be deleted on
# `deletion`; name may be None (no display name set)
def warning_email(
    name: str | None, deletion: datetime, site_url: str
) -> tuple[str, str]:
    date = format_date(deletion)
    subject = f"Your Diagnosis Unknown account will be deleted on {date}"
    greeting = f"Hello {name}," if name else "Hello,"
    body = f"""{greeting}

You haven't used your Diagnosis Unknown account for almost two years.
To protect your data, we delete accounts that haven't been used for two
years.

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
