# Author:      Wajid Ali Saleem Chaudhry
# Description: Test helper — asserts a block raises a DomainError with
#              the given code.

from contextlib import contextmanager

import pytest

from app.domain.errors import DomainError


# with raises_domain("NOT_ENOUGH_MOVES"): ...
@contextmanager
def raises_domain(code: str):
    with pytest.raises(DomainError) as caught:
        yield caught
    assert caught.value.code == code
