# Author:      Wajid Ali Saleem Chaudhry
# Description: DomainError — a broken game or workflow rule, carrying a
#              stable code the API maps to an HTTP status.


# A rule said no; code is machine-readable (e.g. "NOT_ENOUGH_MOVES")
class DomainError(Exception):
    # Store the code alongside the human-readable message
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message
