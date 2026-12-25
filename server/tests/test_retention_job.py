# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for the retention job's parts that need no
#              database — the warning email text, the job settings, the
#              exit code and the SMTP mailer (against a fake server).

import contextlib
import smtplib
from datetime import UTC, datetime

import pytest

from app.config import MailSettings, load_job_settings
from app.jobs import mailer as mailer_module
from app.jobs import retention
from app.jobs.emails import format_date, format_period, warning_email
from app.jobs.mailer import MailUnavailableError, SmtpMailer

DELETION = datetime(2026, 12, 4, 9, tzinfo=UTC)
SITE = "https://diagnosis.example"

# --- Warning email ---


# Dates read naturally: 4 December 2026
def test_format_date_has_no_leading_zero():
    assert format_date(DELETION) == "4 December 2026"


# Whole years read as years; anything else in days
@pytest.mark.parametrize(
    ("days", "text"),
    [(365, "1 year"), (730, "2 years"), (400, "400 days")],
)
def test_format_period(days, text):
    assert format_period(days) == text


# The email names the account's own period, not a fixed one (H7)
def test_warning_email_states_the_accounts_period():
    _subject, body = warning_email("Sam", DELETION, SITE, 1095)
    assert "haven't been used for\n3 years." in body
    assert "two years" not in body


# The email gives the date, the way to keep the account and the site
def test_warning_email_says_when_and_how_to_keep_the_account():
    subject, body = warning_email("Sam", DELETION, SITE, 730)
    assert subject == (
        "Your Diagnosis Unknown account will be deleted on 4 December 2026"
    )
    assert body.startswith("Hello Sam,\n")
    assert "deleted on 4 December 2026" in body
    assert "sign in any time before then" in body
    # The address as plain text on its own line, not a tracking link
    assert f"\n{SITE}\n" in body
    assert '"Deleted user"' in body
    assert "Delete\naccount" in body


# No display name: a plain greeting
def test_warning_email_without_a_name():
    _subject, body = warning_email(None, DELETION, SITE, 730)
    assert body.startswith("Hello,\n")


# A name saved before M14 can't add lines or headers to the email
def test_warning_email_strips_control_characters_from_the_name():
    _subject, body = warning_email("Sam\r\nBcc: x\x00\x7f", DELETION, SITE, 730)
    assert body.startswith("Hello SamBcc: x,\n")
    _subject, body = warning_email("\n\t", DELETION, SITE, 730)
    assert body.startswith("Hello,\n")


# Nothing phishing-like: no password asks, no pressure
def test_warning_email_never_asks_for_a_password_or_rushes():
    _subject, body = warning_email("Sam", DELETION, SITE, 730)
    lowered = body.lower()
    assert "never ask for your password" in lowered
    for pushy in ("urgent", "immediately", "act now", "click here", "?"):
        assert pushy not in lowered


# Lines short enough for plain-text mail clients
def test_warning_email_lines_fit_plain_text_clients():
    _subject, body = warning_email("Sam", DELETION, SITE, 730)
    assert max(len(line) for line in body.splitlines()) <= 72


# --- Settings ---

JOB_ENV = {
    "JOB_DATABASE_URL": "postgresql://job@db/postgres",
    "SITE_URL": "https://diagnosis.example/",
    "SMTP_HOST": "smtp.example",
    "MAIL_FROM": "no-reply@diagnosis.example",
}


# Port 587 and STARTTLS unless told otherwise
def test_job_settings_defaults():
    settings = load_job_settings(JOB_ENV)
    assert settings.site_url == SITE
    assert settings.mail == MailSettings(
        host="smtp.example",
        port=587,
        sender="no-reply@diagnosis.example",
    )


# Local Mailpit: its port, no TLS
def test_job_settings_for_local_mailpit():
    env = JOB_ENV | {"SMTP_PORT": "54325", "SMTP_STARTTLS": "false"}
    mail = load_job_settings(env).mail
    assert (mail.port, mail.starttls) == (54325, False)


# Each required setting is named when missing
@pytest.mark.parametrize("name", list(JOB_ENV))
def test_job_settings_require(name):
    env = {key: value for key, value in JOB_ENV.items() if key != name}
    with pytest.raises(RuntimeError, match=name):
        load_job_settings(env)


# SMTP_STARTTLS must be true or false
def test_job_settings_reject_odd_starttls():
    with pytest.raises(RuntimeError, match="SMTP_STARTTLS"):
        load_job_settings(JOB_ENV | {"SMTP_STARTTLS": "yes"})


# --- Exit code ---


# Any failure makes the job exit 1, so the scheduler can alert someone
@pytest.mark.parametrize(
    ("report", "code"),
    [
        (retention.RunReport(warned=3, deleted=2, exempt=1), 0),
        (retention.RunReport(skipped=True), 0),
        (retention.RunReport(warn_failed=1), 1),
        (retention.RunReport(delete_failed=1), 1),
        (retention.RunReport(cleanup_failed=1), 1),
        (retention.RunReport(stopped_early=True), 1),
    ],
)
def test_exit_code(monkeypatch, report, code):
    settings = load_job_settings(JOB_ENV)
    monkeypatch.setattr(retention, "load_job_settings", lambda: settings)
    monkeypatch.setattr(
        retention.psycopg,
        "connect",
        lambda *_args, **_kwargs: contextlib.nullcontext(),
    )
    monkeypatch.setattr(retention, "run", lambda *_args, **_kwargs: report)
    assert retention.main([]) == code


# --- Mailer ---


# Stands in for smtplib.SMTP and records what happens to it
class FakeSmtp:
    instances: list["FakeSmtp"] = []
    fail_send: Exception | None = None

    # Record the connection details
    def __init__(self, host, port, timeout):
        self.address = (host, port, timeout)
        self.calls: list[str] = []
        self.sent: list = []
        FakeSmtp.instances.append(self)

    # Record the TLS upgrade
    def starttls(self, context):
        self.calls.append("starttls")

    # Record the login
    def login(self, user, password):
        self.calls.append(f"login:{user}:{password}")

    # Record (or fail) a send
    def send_message(self, message):
        if FakeSmtp.fail_send:
            raise FakeSmtp.fail_send
        self.sent.append(message)

    # Record a polite goodbye
    def quit(self):
        self.calls.append("quit")

    # Record a hard close
    def close(self):
        self.calls.append("close")


# smtplib.SMTP replaced by FakeSmtp for one test
@pytest.fixture
def fake_smtp(monkeypatch):
    FakeSmtp.instances = []
    FakeSmtp.fail_send = None
    monkeypatch.setattr(mailer_module.smtplib, "SMTP", FakeSmtp)
    return FakeSmtp


MAIL = MailSettings(
    host="smtp.example",
    port=587,
    sender="no-reply@diagnosis.example",
    user="mailer",
    password="secret",
)


# A run with nothing to send never connects
def test_mailer_connects_only_when_sending(fake_smtp):
    with SmtpMailer(MAIL):
        pass
    assert fake_smtp.instances == []


# Several emails share one secured, logged-in connection
def test_mailer_sends_plain_text_over_one_connection(fake_smtp):
    with SmtpMailer(MAIL) as mailer:
        mailer.send("a@example.com", "Subject A", "Body A\n")
        mailer.send("b@example.com", "Subject B", "Body B\n")
    (smtp,) = fake_smtp.instances
    assert smtp.address == ("smtp.example", 587, 30)
    assert smtp.calls == ["starttls", "login:mailer:secret", "quit"]
    first = smtp.sent[0]
    assert first["From"] == ("Diagnosis Unknown <no-reply@diagnosis.example>")
    assert (first["To"], first["Subject"]) == ("a@example.com", "Subject A")
    assert first.get_content_type() == "text/plain"
    assert first.get_content() == "Body A\n"


# No STARTTLS or login when the settings say so
def test_mailer_skips_tls_and_login_for_mailpit(fake_smtp):
    local = MailSettings(
        host="127.0.0.1", port=54325, sender="x@y.z", starttls=False
    )
    with SmtpMailer(local) as mailer:
        mailer.send("a@example.com", "S", "B\n")
    assert fake_smtp.instances[0].calls == ["quit"]


# A dropped connection is reported as the server being unavailable,
# and the next send opens a fresh one
def test_mailer_reconnects_after_a_dropped_connection(fake_smtp):
    with SmtpMailer(MAIL) as mailer:
        fake_smtp.fail_send = smtplib.SMTPServerDisconnected("gone")
        with pytest.raises(MailUnavailableError):
            mailer.send("a@example.com", "S", "B\n")
        fake_smtp.fail_send = None
        mailer.send("b@example.com", "S", "B\n")
    assert len(fake_smtp.instances) == 2
    assert fake_smtp.instances[1].sent[0]["To"] == "b@example.com"


# One refused address keeps the connection for the next message
def test_refused_recipient_keeps_the_connection(fake_smtp):
    with SmtpMailer(MAIL) as mailer:
        fake_smtp.fail_send = smtplib.SMTPRecipientsRefused(
            {"a@example.com": (550, b"no such user")}
        )
        with pytest.raises(smtplib.SMTPRecipientsRefused):
            mailer.send("a@example.com", "S", "B\n")
        fake_smtp.fail_send = None
        mailer.send("b@example.com", "S", "B\n")
    assert len(fake_smtp.instances) == 1


# A server that can't be reached (or refuses our login) is unavailable
def test_unreachable_server_is_unavailable(monkeypatch):
    # smtplib.SMTP stand-in that can't connect
    def refuse(*_args, **_kwargs):
        raise ConnectionRefusedError("down")

    monkeypatch.setattr(mailer_module.smtplib, "SMTP", refuse)
    with SmtpMailer(MAIL) as mailer, pytest.raises(MailUnavailableError):
        mailer.send("a@example.com", "S", "B\n")


# A newline in an address can't add headers
def test_mailer_refuses_header_injection(fake_smtp):
    with SmtpMailer(MAIL) as mailer, pytest.raises(ValueError):
        mailer.send("a@example.com\nBcc: x@evil.example", "S", "B\n")
