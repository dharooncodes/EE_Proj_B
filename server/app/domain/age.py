# Author:      Wajid Ali Saleem Chaudhry
# Description: The sign-up age gate (compliance C2): users confirm they
#              are at least the minimum age; no date of birth is kept.

from app.domain.errors import DomainError

# No deployment may set a lower minimum (UK/EU Article 8, US COPPA)
MIN_AGE_FLOOR = 13
# The default minimum: the EU age of digital consent (decision 4)
DEFAULT_MIN_AGE = 16


# The configured minimum age, or ValueError if it is below the floor
def valid_min_age(value: int) -> int:
    if value < MIN_AGE_FLOOR:
        raise ValueError(f"Minimum age must be at least {MIN_AGE_FLOOR}")
    return value


# Raise unless the age the user confirmed meets the required minimum
# (a client showing an older, lower minimum is refused, not trusted)
def check_age_confirmed(confirmed_min_age: int, required: int) -> None:
    if confirmed_min_age < required:
        raise DomainError(
            "AGE_REQUIREMENT",
            f"You must be {required} or over to use Diagnosis Unknown",
        )
