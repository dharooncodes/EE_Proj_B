# Author:      Wajid Ali Saleem Chaudhry
# Description: One-line member fields (M14) — names and pronouns refuse
#              control and bidi characters; outer whitespace is still
#              trimmed first, and join codes keep accepting any spacing.

import pytest
from pydantic import TypeAdapter, ValidationError

from app.api.member_schemas import (
    DisplayName,
    JoinCodeText,
    OrgName,
    PronounsText,
)

FIELDS = [DisplayName, OrgName, PronounsText]
LINE_SEPARATOR = chr(0x2028)
RIGHT_TO_LEFT_OVERRIDE = chr(0x202E)
RIGHT_TO_LEFT_ISOLATE = chr(0x2067)
BAD = [
    f"a{char}b"
    for char in (
        "\n",
        "\r",
        "\t",
        "\x00",
        "\x7f",
        "\x85",
        LINE_SEPARATOR,
        RIGHT_TO_LEFT_OVERRIDE,
        RIGHT_TO_LEFT_ISOLATE,
    )
]


# Newlines, tabs, NUL, DEL, C1 controls, line separators and bidi
# overrides inside the value are refused
@pytest.mark.parametrize("field", FIELDS)
@pytest.mark.parametrize("bad", BAD)
def test_control_characters_are_refused(field, bad):
    with pytest.raises(ValidationError):
        TypeAdapter(field).validate_python(bad)


# Ordinary names, accents and emoji still pass
@pytest.mark.parametrize("good", ["Sam", "Zoë O'Neil", "Dr. Ana-Lí 🩺"])
def test_ordinary_names_pass(good):
    assert TypeAdapter(DisplayName).validate_python(good) == good


# Whitespace around the name is trimmed before the check, so a stray
# trailing newline from a paste is not an error
def test_outer_whitespace_is_trimmed_first():
    assert TypeAdapter(DisplayName).validate_python("\n Sam \t") == "Sam"


# Join codes still accept stray spacing; normalize_join_code drops it
def test_join_codes_accept_any_whitespace():
    code = "NRTH\tFD26\n"
    assert TypeAdapter(JoinCodeText).validate_python(code) == code
