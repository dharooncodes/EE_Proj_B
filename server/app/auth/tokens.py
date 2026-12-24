# Author:      Wajid Ali Saleem Chaudhry
# Description: Supabase access-token verification (S2) — signature
#              against Supabase's published keys, plus expiry, issuer,
#              audience and algorithm.

import logging
import time
from collections.abc import Callable
from typing import Any, NamedTuple
from uuid import UUID

import jwt

from app.config import AuthSettings

log = logging.getLogger("app.auth")

# Supabase signs user tokens with an ES256 key; anything else
# (including "none" or a symmetric HS256 forgery) is refused
ALGORITHMS = ["ES256"]

# Claims a token must carry to be considered at all
REQUIRED_CLAIMS = ["exp", "iat", "sub", "iss", "aud"]

# Seconds of clock difference tolerated between us and Supabase, so a
# token issued "just now" by a slightly fast clock is not refused
CLOCK_LEEWAY_SECONDS = 30

# Given a raw token, return the public key to check its signature with
type KeyLookup = Callable[[str], Any]


# Raised for any token we will not accept — the reason stays internal
class InvalidTokenError(Exception):
    pass


# Raised when Supabase's public keys can't be loaded, so the token can't
# be judged either way. Not an InvalidTokenError: that becomes a 401,
# which signs the user out.
class KeysUnavailableError(Exception):
    pass


# Who a valid token belongs to. email is the login's address, which
# Supabase only changes after the user confirms it; None if absent.
# password_at is when the user last typed their password (Unix
# seconds, from the amr claim, kept across token refreshes); None if
# the session didn't start with a password. aal is how strongly this
# session signed in: "aal2" once an authenticator code was accepted.
class Identity(NamedTuple):
    id: UUID
    email: str | None
    password_at: int | None = None
    aal: str = "aal1"


# Latest password sign-in time in Supabase's amr claim, a list of
# {"method", "timestamp"} entries; anything malformed counts as none
def _password_at(claims: dict) -> int | None:
    entries = claims.get("amr")
    if not isinstance(entries, list):
        return None
    times = [
        entry["timestamp"]
        for entry in entries
        if isinstance(entry, dict)
        and entry.get("method") == "password"
        and type(entry.get("timestamp")) is int
    ]
    return max(times, default=None)


JWKS_TIMEOUT = 5  # seconds; PyJWT's default of 30 ties up a worker (M17)
# A token naming an unknown key refetches the JWKS at most this often,
# so forged kids can't make every request a network call (M17). Set
# here, not left to PyJWT's default, so an upgrade can't drop it.
JWKS_REFRESH_COOLDOWN = 30  # seconds
# How long fetched keys are trusted, so also how long a key Supabase has
# revoked keeps working
JWKS_LIFESPAN = 300  # seconds
# Wait after a failed fetch. PyJWT holds a lock while it fetches, so
# without this, requests in an outage would queue to each run a fetch of
# their own and tie up the worker threads.
JWKS_RETRY_SECONDS = 10


# PyJWT's key client, telling "couldn't load the keys" apart from "no
# such key" and backing off after a failed load
class _JwksClient(jwt.PyJWKClient):
    _retry_at = 0.0  # monotonic time before which no fetch is tried
    _fetching = False  # a fetch is running now

    # Find a cached key without PyJWT's lock, so a slow fetch (which
    # anyone can start with an unknown key id) can't stall valid users.
    # Unknown ids don't queue behind that fetch either: enough of them
    # would fill the worker threads valid users need. With no cached set
    # at all, everyone waits for the first one.
    def get_signing_key(self, kid: str) -> jwt.PyJWK:
        cached = self.jwk_set_cache.get()
        key = self.match_kid(cached.keys, kid) if cached and kid else None
        if key and key.public_key_use in ("sig", None):
            return key
        if cached and self._fetching:
            raise KeysUnavailableError("JWKS fetch in progress")
        return super().get_signing_key(kid)

    # Fetch the key set; PyJWT calls this with its lock held
    def fetch_data(self) -> Any:
        if time.monotonic() < self._retry_at:
            raise KeysUnavailableError("JWKS fetch failed recently")
        self._fetching = True
        try:
            return super().fetch_data()
        except Exception as error:  # whatever it was, no keys loaded
            self._retry_at = time.monotonic() + JWKS_RETRY_SECONDS
            log.warning("JWKS fetch failed: %s", type(error).__name__)
            raise KeysUnavailableError("JWKS fetch failed") from error
        finally:
            self._fetching = False


# Key lookup backed by Supabase's JWKS endpoint. Only the whole set is
# cached: PyJWT's per-key cache (cache_keys) never expires, so a revoked
# key would be trusted until a restart.
def jwks_key_lookup(jwks_url: str) -> KeyLookup:
    client = _JwksClient(
        jwks_url,
        cache_keys=False,
        lifespan=JWKS_LIFESPAN,
        timeout=JWKS_TIMEOUT,
        cooldown_duration=JWKS_REFRESH_COOLDOWN,
    )
    return client.get_signing_key_from_jwt


# Checks tokens and returns the user id inside them
class TokenVerifier:
    # key_lookup is injectable so tests can sign with their own key
    def __init__(
        self, settings: AuthSettings, key_lookup: KeyLookup | None = None
    ):
        self._settings = settings
        self._key_lookup = key_lookup or jwks_key_lookup(settings.jwks_url)

    # User id from a valid token; raises InvalidTokenError otherwise
    def verify(self, token: str) -> UUID:
        return self.verify_identity(token).id

    # The caller from a valid token; raises InvalidTokenError
    # otherwise. Only what Supabase itself sets is trusted — role and
    # org come from our users table (S3), never from the
    # user-editable user_metadata. KeysUnavailableError passes through.
    def verify_identity(self, token: str) -> Identity:
        try:
            claims = jwt.decode(
                token,
                self._key_lookup(token),
                algorithms=ALGORITHMS,
                audience=self._settings.audience,
                issuer=self._settings.issuer,
                leeway=CLOCK_LEEWAY_SECONDS,
                options={"require": REQUIRED_CLAIMS},
            )
            # Guest sessions are not accounts; only a real user may play
            if claims.get("is_anonymous") is True:
                raise InvalidTokenError("Anonymous session")
            email = claims.get("email")
            return Identity(
                UUID(claims["sub"]),
                email if isinstance(email, str) and email else None,
                _password_at(claims),
                # Anything but an exact "aal2" counts as the weaker level
                "aal2" if claims.get("aal") == "aal2" else "aal1",
            )
        except (jwt.PyJWTError, ValueError, TypeError) as error:
            raise InvalidTokenError(str(error)) from error
