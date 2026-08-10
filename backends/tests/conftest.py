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


@pytest.fixture(autouse=True)
def reset_llm_gateway_breaker():
    """
    `llm_gateway._FAILURES` / `_COOLDOWN_UNTIL` are module-level dicts, not
    per-request state — anything that makes a provider fail three times in one
    test (`test_planner_provider_chain.py`, `test_chat_groq_stream.py`, …)
    opens that provider's breaker for `COOLDOWN_S` (45s), and every test that
    runs in that window — in ANY file, since pytest shares the process — sees
    the provider silently skipped by `order_for` instead of called. That is
    indistinguishable from a real bug in whichever test happens to run next,
    and was exactly that: several provider-chain tests failed only when run as
    part of the full suite, never in isolation, until this fixture existed.
    """
    import llm_gateway

    llm_gateway._FAILURES.clear()
    llm_gateway._COOLDOWN_UNTIL.clear()
    yield
    llm_gateway._FAILURES.clear()
    llm_gateway._COOLDOWN_UNTIL.clear()
