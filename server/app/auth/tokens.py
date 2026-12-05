# Author:      Wajid Ali Saleem Chaudhry
# Description: Supabase access-token verification (S2) — signature
#              against Supabase's published keys, plus expiry, issuer,
#              audience and algorithm.

from collections.abc import Callable
from typing import Any, NamedTuple
from uuid import UUID

import jwt

from app.config import AuthSettings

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


# Key lookup backed by Supabase's JWKS endpoint, cached for 5 minutes
def jwks_key_lookup(jwks_url: str) -> KeyLookup:
    client = jwt.PyJWKClient(
        jwks_url,
        cache_keys=True,
        lifespan=300,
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
    # user-editable user_metadata.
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
