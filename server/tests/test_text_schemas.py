# Author:      Wajid Ali Saleem Chaudhry
# Description: Free text fields — a NUL character, which Postgres can't
#              store, is refused everywhere; longer text keeps its line
#              breaks, while titles and reviewer credits are one line.

import pytest
from pydantic import TypeAdapter, ValidationError

from app.api import author_schemas, schemas
from app.api.author_schemas import (
    LongText,
    OptionalLong,
    OptionalShort,
    ReviewerText,
    ShortText,
    TitleText,
)
from app.api.member_schemas import EmailText

MULTI_LINE = [
    schemas.NoteText,
    schemas.QuestionText,
    schemas.text(1000),
    author_schemas.NoteText,
    ShortText,
    LongText,
    OptionalShort,
    OptionalLong,
]
ONE_LINE = [TitleText, ReviewerText]
RIGHT_TO_LEFT_OVERRIDE = chr(0x202E)


# NUL is refused wherever it sits in the value
@pytest.mark.parametrize("field", MULTI_LINE + ONE_LINE)
@pytest.mark.parametrize("bad", ["\x00", "a\x00b", "a\n\x00", "a\x00\n"])
def test_nul_is_refused(field, bad):
    with pytest.raises(ValidationError):
        TypeAdapter(field).validate_python(bad)


# The email is looked up in the database, so NUL is refused there too
@pytest.mark.parametrize("bad", ["a\x00@example.com", "a@example\x00.com"])
def test_nul_in_email_is_refused(bad):
    with pytest.raises(ValidationError):
        TypeAdapter(EmailText).validate_python(bad)


# Notes and other longer text keep line breaks and tabs
@pytest.mark.parametrize("field", MULTI_LINE)
def test_line_breaks_are_kept(field):
    value = "First line\n\n\tSecond line 🩺"
    assert TypeAdapter(field).validate_python(value) == value


# Titles and reviewer credits refuse line breaks and bidi overrides
@pytest.mark.parametrize("field", ONE_LINE)
@pytest.mark.parametrize("bad", ["a\nb", f"a{RIGHT_TO_LEFT_OVERRIDE}b"])
def test_one_line_fields(field, bad):
    with pytest.raises(ValidationError):
        TypeAdapter(field).validate_python(bad)


# A draft's title may still be blank; the domain rules report it
def test_blank_title_is_left_to_the_domain():
    assert TypeAdapter(TitleText).validate_python("  ") == ""
