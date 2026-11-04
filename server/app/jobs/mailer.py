# Author:      Wajid Ali Saleem Chaudhry
# Description: Plain-text email over SMTP for the retention job, using
#              only the standard library. Connects on the first send so
#              a run with nothing to send never opens a connection.

import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr
from typing import Protocol

from app.config import MailSettings

# How the sender appears in inboxes
SENDER_NAME = "Diagnosis Unknown"

# Seconds to wait on the mail server before giving up
SMTP_TIMEOUT = 30


# The mail server itself can't be reached (as opposed to one message
# being refused): retrying more addresses now won't help
class MailUnavailableError(Exception):
    pass


# Refusals of one message (its recipient, sender or content); the
# connection stays usable for the next one
MESSAGE_REFUSED = (
    smtplib.SMTPRecipientsRefused,
    smtplib.SMTPSenderRefused,
    smtplib.SMTPDataError,
)


# Anything that can send one plain-text email (tests use a fake)
class Mailer(Protocol):
    # Send body to `to` under subject; raises on failure
    def send(self, to: str, subject: str, body: str) -> None: ...


# Sends through one SMTP connection, opened lazily and closed on exit
class SmtpMailer:
    # Remember the settings; nothing is opened yet
    def __init__(self, settings: MailSettings):
        self._settings = settings
        self._smtp: smtplib.SMTP | None = None

    # Usable as a context manager so the connection is always closed
    def __enter__(self) -> "SmtpMailer":
        return self

    # Close the connection, if one was opened
    def __exit__(self, *_exc) -> None:
        self.close()

    # Open, secure and log in to the mail server
    def _connect(self) -> smtplib.SMTP:
        mail = self._settings
        smtp = smtplib.SMTP(mail.host, mail.port, timeout=SMTP_TIMEOUT)
        try:
            if mail.starttls:
                smtp.starttls(context=ssl.create_default_context())
            if mail.user:
                smtp.login(mail.user, mail.password or "")
        except BaseException:
            smtp.close()
            raise
        return smtp

    # Send one plain-text message. A refused message raises its own
    # error and keeps the connection; a lost or impossible connection
    # raises MailUnavailableError (and is reopened on the next send).
    def send(self, to: str, subject: str, body: str) -> None:
        message = EmailMessage()
        message["From"] = formataddr((SENDER_NAME, self._settings.sender))
        message["To"] = to
        message["Subject"] = subject
        message.set_content(body)
        if self._smtp is None:
            try:
                self._smtp = self._connect()
            except (smtplib.SMTPException, OSError) as error:
                # Down, unreachable or a refused login: every send fails
                raise MailUnavailableError(type(error).__name__) from error
        try:
            self._smtp.send_message(message)
        except MESSAGE_REFUSED:
            raise
        except (smtplib.SMTPException, OSError) as error:
            self.close()
            raise MailUnavailableError(type(error).__name__) from error

    # Say goodbye to the server; errors on the way out don't matter
    def close(self) -> None:
        if self._smtp is not None:
            try:
                self._smtp.quit()
            except (smtplib.SMTPException, OSError):
                self._smtp.close()
            self._smtp = None
