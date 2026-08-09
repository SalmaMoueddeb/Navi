"""
Identity for every route.

WHY user_id IS NOT READ FROM THE REQUEST BODY. An earlier draft of the API took
`user_id` as a body field. On a mobile client that is a field any user can edit,
so reading one person's behavioural profile — tremor, reading difficulty,
struggle scores — would take changing one string. The id comes from a signed
token or the request is refused.

The same token is forwarded to PostgREST for reads, so RLS is doing real work
rather than being switched on in the schema and bypassed by a service-role key
on every call. The service-role key is reserved for rollup writes, where the
server is legitimately acting on the user's behalf.

TWO WAYS TO VERIFY THE TOKEN.

  1. SUPABASE_JWT_SECRET (optional, local HS256 decode) — fast, no network.
  2. Supabase Auth API (default) — GET /auth/v1/user with the caller's Bearer
     token. Needs only SUPABASE_URL + the anon (or service-role) key you already
     have. This is what most people mean by "I already configured Supabase": the
     JWT secret in the dashboard is a third, different value, and you do not need
     it if the Auth API path is available.
"""

from typing import Optional

import httpx
import jwt
from fastapi import Header, HTTPException

import config


class AuthenticatedUser:
    """A verified caller: their id, and the token to act as them with."""

    def __init__(self, user_id: str, token: str):
        self.user_id = user_id
        self.token = token


def _token_from_header(authorization: Optional[str]) -> str:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Missing bearer token")
    return authorization.split(" ", 1)[1].strip()


def _decode_locally(token: str) -> Optional[str]:
    """
    Verify with SUPABASE_JWT_SECRET when it is a real secret.

    Returns the user id on success, or None when local verify is unavailable /
    the secret does not match — so the caller can fall through to the Auth API.

    WHY NONE ON InvalidTokenError. A wrong value in SUPABASE_JWT_SECRET (the
    service-role key, an old secret, a placeholder that looked real) used to
    hard-fail here with 401 and never ask Supabase. The phone was signed in;
    only our local guess of the signing key was wrong.
    """
    if not config._looks_configured(config.SUPABASE_JWT_SECRET):
        return None

    try:
        claims = jwt.decode(
            token,
            config.SUPABASE_JWT_SECRET,
            algorithms=["HS256"],
            audience="authenticated",
        )
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expired")
    except jwt.InvalidTokenError as exc:
        print(f"[auth] local JWT verify failed ({exc}); falling back to Supabase Auth API")
        return None

    user_id = claims.get("sub")
    if not user_id:
        return None
    return user_id


async def _verify_via_supabase(token: str) -> str:
    """
    Ask Supabase whether this access token is still a real signed-in user.

    Uses the same URL + anon key you already put in .env for the database
    client. No JWT secret required.
    """
    if not config._looks_configured(config.SUPABASE_URL):
        raise HTTPException(
            status_code=503,
            detail="SUPABASE_URL is not configured; cannot verify tokens",
        )

    # Prefer the anon key for Auth checks — same key the mobile app uses.
    # Strip: a trailing newline or quote left in .env shows up as "Invalid API key".
    api_key = (config.SUPABASE_ANON_KEY or config.SUPABASE_SERVICE_ROLE_KEY or "").strip()
    if not config._looks_configured(api_key):
        raise HTTPException(
            status_code=503,
            detail=(
                "SUPABASE_ANON_KEY (or SUPABASE_SERVICE_ROLE_KEY) is required "
                "to verify tokens without SUPABASE_JWT_SECRET"
            ),
        )

    url = f"{config.SUPABASE_URL.rstrip('/')}/auth/v1/user"
    headers = {
        "Authorization": f"Bearer {token.strip()}",
        "apikey": api_key,
    }

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.get(url, headers=headers)
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Could not reach Supabase Auth to verify the session: {exc}",
        )

    if response.status_code >= 400:
        # Surface Supabase's own reason in the log; the client only gets a short
        # message. "Invalid JWT" vs "missing sub claim" vs a wrong apikey are
        # different fixes and look identical as a bare 401.
        body = response.text[:300]
        print(f"[auth] Supabase Auth /user -> {response.status_code}: {body}")
        raise HTTPException(
            status_code=401,
            detail=(
                "Invalid or expired token"
                if response.status_code == 401
                else f"Supabase rejected the token ({response.status_code})"
            ),
        )

    data = response.json()
    user_id = data.get("id")
    if not user_id:
        raise HTTPException(status_code=401, detail="Token has no subject")
    return user_id


async def current_user(authorization: Optional[str] = Header(None)) -> AuthenticatedUser:
    """FastAPI dependency. 401 unless the caller presents a valid Supabase session."""
    token = _token_from_header(authorization)

    # Auth API first: needs only URL + anon/service key, which is what people
    # actually configure. Local JWT secret is an optional fast path after that.
    try:
        user_id = await _verify_via_supabase(token)
    except HTTPException as exc:
        if exc.status_code != 503:
            # Real rejection from Supabase (expired / invalid). Do not mask it
            # with a second guess from a possibly-wrong local secret.
            raise
        user_id = _decode_locally(token)
        if user_id is None:
            raise

    return AuthenticatedUser(user_id=user_id, token=token)


async def optional_user(
    authorization: Optional[str] = Header(None),
) -> Optional[AuthenticatedUser]:
    """
    Like `current_user`, but tolerates having nobody signed in.

    The mini-games run before login, so a request can legitimately arrive with
    no session. A malformed or expired token is still an error — this is for
    "not signed in yet", not "signed in badly".
    """
    if not authorization:
        return None
    return await current_user(authorization)
