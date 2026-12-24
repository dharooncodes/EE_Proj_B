# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for the check that keeps the database tests
#              (tests_db/) on a local stack. Needs no database.

import pytest

from tests_db.helpers import require_local, require_local_api


# No PGHOSTADDR from the developer's own shell
@pytest.fixture(autouse=True)
def no_hostaddr(monkeypatch):
    monkeypatch.delenv("PGHOSTADDR", raising=False)


# Every way of naming this machine is allowed, and returned unchanged
@pytest.mark.parametrize(
    "url",
    [
        "postgresql://u:pw@127.0.0.1:54322/postgres",
        "postgresql://u:pw@localhost/postgres",
        "postgresql://u:pw@[::1]:5432/postgres",
        "host=localhost dbname=postgres",
    ],
)
def test_local_allowed(url):
    assert require_local("TEST_URL", url) == url


# A remote host anywhere in the string, or none at all, is refused
# without showing the password
@pytest.mark.parametrize(
    "url",
    [
        "postgresql://u:pw@db.example.com/postgres",
        "postgresql://u:pw@localhost.example.com/postgres",
        "postgresql://localhost:pw@db.example.com/127.0.0.1",
        "postgresql://u:pw@localhost,db.example.com/postgres",
        "postgresql://u:pw@localhost/postgres?host=db.example.com",
        "postgresql://u:pw@localhost/postgres?hostaddr=203.0.113.5",
        "postgresql:///postgres?password=pw",
        "postgresql://u:x@pw@db.example.com/postgres",
    ],
)
def test_other_hosts_refused(url):
    with pytest.raises(RuntimeError, match="TEST_URL must point") as caught:
        require_local("TEST_URL", url)
    assert "pw" not in str(caught.value)


# A url libpq can't read is refused without quoting it
@pytest.mark.parametrize(
    "url",
    [
        "postgresql://u:pw%zz@localhost/postgres",
        "postgres//u:pw@localhost/postgres",
    ],
)
def test_malformed_refused(url):
    with pytest.raises(RuntimeError, match="not a valid") as caught:
        require_local("TEST_URL", url)
    assert "pw" not in str(caught.value)


# PGHOSTADDR would redirect even a local url
def test_hostaddr_from_env_refused(monkeypatch):
    monkeypatch.setenv("PGHOSTADDR", "203.0.113.5")
    with pytest.raises(RuntimeError, match="must point"):
        require_local("TEST_URL", "postgresql://u:pw@localhost/postgres")


# The Supabase API must be local too
def test_api_url():
    local = "http://127.0.0.1:54321"
    assert require_local_api("TEST_URL", local) == local
    for url in ("https://abc.supabase.co", "https://localhost.example.com", ""):
        with pytest.raises(RuntimeError, match="must point"):
            require_local_api("TEST_URL", url)
