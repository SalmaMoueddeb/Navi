"""Reject password purpose on /transcribe; accept shape of bias defaults."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")

from fastapi.testclient import TestClient  # noqa: E402

from main import app  # noqa: E402
from routers import voice as voice_router  # noqa: E402


def test_parse_bias_defaults():
    bias = voice_router._parse_bias(None)
    assert "Navi" in bias
    assert "HeyNavi" in bias
    assert "med.tn" in bias
    assert all(" " not in w and "," not in w for w in bias)


def test_parse_bias_json():
    bias = voice_router._parse_bias('["foo","bar","Hey Navi"]')
    assert bias == ["foo", "bar", "HeyNavi"]


def test_transcribe_rejects_password_purpose():
    client = TestClient(app)
    files = {"file": ("x.m4a", b"\x00" * 128, "audio/m4a")}
    data = {"purpose": "password", "language": "fr"}
    res = client.post("/api/v1/voice/transcribe", files=files, data=data)
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is False
    assert body["text"] == ""
