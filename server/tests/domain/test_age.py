# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for the sign-up age gate (compliance C2).

import pytest

from app.domain.age import (
    DEFAULT_MIN_AGE,
    MIN_AGE_FLOOR,
    check_age_confirmed,
    valid_min_age,
)
from tests.domain.helpers import raises_domain


# The default is 16 and nothing below 13 is ever allowed
def test_defaults():
    assert (DEFAULT_MIN_AGE, MIN_AGE_FLOOR) == (16, 13)


# A minimum at or above the floor is kept
@pytest.mark.parametrize("value", [13, 16, 18])
def test_valid_min_age(value):
    assert valid_min_age(value) == value


# A minimum below the floor is refused
def test_min_age_below_floor():
    with pytest.raises(ValueError, match="at least 13"):
        valid_min_age(12)


# Confirming the required age, or an older one, passes
@pytest.mark.parametrize("confirmed", [16, 18])
def test_age_confirmed(confirmed):
    check_age_confirmed(confirmed, 16)


# Confirming a lower age than the server requires is refused
def test_age_too_low():
    with raises_domain("AGE_REQUIREMENT"):
        check_age_confirmed(13, 16)
