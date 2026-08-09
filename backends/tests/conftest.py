"""
Shared test harness — local JWT verification without calling Supabase Auth.
"""

import os

import pytest
from fastapi import HTTPException

os.environ.setdefault(
    "SUPABASE_JWT_SECRET",
    "test-jwt-secret-at-least-32-bytes-long!!",
)
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")


@pytest.fixture(autouse=True)
def local_jwt_auth(monkeypatch):
    import auth as auth_module

    async def verify_local(token: str) -> str:
        user_id = auth_module._decode_locally(token)
        if not user_id:
            raise HTTPException(status_code=401, detail="Invalid or expired token")
        return user_id

    monkeypatch.setattr(auth_module, "_verify_via_supabase", verify_local)
