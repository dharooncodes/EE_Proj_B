# Author:      Wajid Ali Saleem Chaudhry
# Description: Test-only token issuer — a throwaway ES256 key standing
#              in for Supabase's, so tests can mint valid, expired or
#              tampered access tokens for any user id.

import time

import jwt
from cryptography.hazmat.primitives.asymmetric import ec

from app.auth.tokens import TokenVerifier
from app.config import AuthSettings

SETTINGS = AuthSettings(
    jwks_url="http://unused.invalid/jwks.json",
    issuer="http://127.0.0.1:54321/auth/v1",
)


# An amr claim: the password was typed `age` seconds ago
def password_typed(age=0):
    return [{"method": "password", "timestamp": int(time.time()) - age}]


# Signs tokens with its own key and verifies them like the API does
class TestIssuer:
    __test__ = False  # not a test class, despite the name

    # Fresh key pair; the verifier only trusts this issuer's public key
    def __init__(self):
        self.private_key = ec.generate_private_key(ec.SECP256R1())
        public_key = self.private_key.public_key()
        self.verifier = TokenVerifier(SETTINGS, lambda _token: public_key)

    # Signed token for user_id; claims/headers override the defaults
    def sign(self, user_id, *, claims=None, headers=None, key=None):
        now = int(time.time())
        payload = {
            "sub": str(user_id),
            "role": "authenticated",
            "is_anonymous": False,
            "iss": SETTINGS.issuer,
            "aud": SETTINGS.audience,
            "iat": now,
            "exp": now + 3600,
        } | (claims or {})
        # A claim set to None is left out entirely
        payload = {k: v for k, v in payload.items() if v is not None}
        return jwt.encode(
            payload,
            key or self.private_key,
            algorithm="ES256",
            headers={"kid": "test"} | (headers or {}),
        )

    # Authorization header for user_id
    def auth(self, user_id, **options):
        return {"Authorization": f"Bearer {self.sign(user_id, **options)}"}


# Signs sessions that have already passed two-step sign-in (M4), for
# tests about something else: admins are refused without it. The rule
# itself is tested with the plain issuer (tests_db/test_mfa.py).
class SteppedUpIssuer(TestIssuer):
    # As TestIssuer.sign, with aal2 unless claims say otherwise
    def sign(self, user_id, *, claims=None, **options):
        claims = {"aal": "aal2"} | (claims or {})
        return super().sign(user_id, claims=claims, **options)
