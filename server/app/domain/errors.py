# Author:      Wajid Ali Saleem Chaudhry
# Description: DomainError — a broken game or workflow rule, carrying a
#              stable code the API maps to an HTTP status.

from typing import NamedTuple


# A rule said no; code is machine-readable (e.g. "NOT_ENOUGH_MOVES")
class DomainError(Exception):
    # Store the code alongside the human-readable message
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


# Where in a case document a problem is ("actions[1].cost") and why
class Problem(NamedTuple):
    field: str
    message: str


# A case document broke several rules at once; all are reported so
# the editor can list them together
class CaseProblemsError(DomainError):
    # Keep every problem; the message summarises how many
    def __init__(self, code: str, problems: list[Problem]):
        count = len(problems)
        noun = "problem" if count == 1 else "problems"
        super().__init__(code, f"{count} {noun} in this case")
        self.problems = tuple(problems)
