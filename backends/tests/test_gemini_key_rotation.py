"""
Three Gemini keys, three quotas — and the cooldown that has to be per key.

WHAT WAS WRONG. `_cooldown_until` was one float for the whole process. A 429 on
any key parked every Gemini call for 60s, which the logs showed exactly:

    [gemini_client] cooling down 55.6s after rate limit
    [agent6] gemini skipped (cooling down after rate limit)     ← ×3

So adding GEMINI_API_KEY_V2 / _V3 on top of that would have bought nothing: the
second key is "skipped", never tried. Google's free tier is per project, so
these really are separate quotas — but only a per-key cooldown can reach them.

The tests below control the key list explicitly rather than reading the ambient
`.env`, so they say the same thing on a machine with one key and on a machine
with three.
"""

import os
import sys

import pytest

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKENDS_DIR not in sys.path:
    sys.path.insert(0, BACKENDS_DIR)

import config  # noqa: E402
import gemini_client  # noqa: E402


THREE_KEYS = [("v3", "key-v3"), ("v2", "key-v2"), ("primary", "key-1")]


@pytest.fixture(autouse=True)
def _reset():
    gemini_client.reset_throttle_for_tests()
    yield
    gemini_client.reset_throttle_for_tests()


@pytest.fixture
def three_keys(monkeypatch):
    monkeypatch.setattr(config, "gemini_keys", lambda client=None: list(THREE_KEYS))
    monkeypatch.setattr(config, "AGENT8_USE_GEMINI", "1")
    monkeypatch.setattr(config, "AGENT6_USE_GEMINI", "1")
    return THREE_KEYS


# --- the bug ----------------------------------------------------------------


def test_THE_BUG_one_rate_limited_key_does_not_park_the_others(three_keys):
    gemini_client._enter_cooldown(60, "v3")

    assert gemini_client.gemini_cooling_down() is False, "v2 and primary are free"
    assert gemini_client.gemini_configured_for("agent8") is True
    assert [label for label, _ in gemini_client._available_keys()] == ["v2", "primary"]


def test_the_pool_is_only_cooling_when_every_key_is(three_keys):
    for label in ("v3", "v2"):
        gemini_client._enter_cooldown(60, label)
    assert gemini_client.gemini_cooling_down() is False, "primary is still free"

    gemini_client._enter_cooldown(60, "primary")
    assert gemini_client.gemini_cooling_down() is True
    assert gemini_client.gemini_configured_for("agent8") is False


def test_no_label_parks_everything_the_way_it_used_to(three_keys):
    # "We do not know which key" is a real state, and four call sites still ask
    # `gemini_cooling_down()` with no argument.
    gemini_client._enter_cooldown(60)
    assert gemini_client.gemini_cooling_down() is True


# --- the rotation actually happening ----------------------------------------


class _Rejected(Exception):
    """Shaped like the SDK error `_is_rate_limit_error` matches on."""

    def __init__(self, message="429 RESOURCE_EXHAUSTED: quota exceeded"):
        super().__init__(message)


def _install_fake_sdk(monkeypatch, behaviour):
    """
    A google.genai stand-in. `behaviour(api_key)` either raises or returns text.
    Records the keys tried, in order — which is the thing under test.
    """
    tried: list[str] = []

    class FakeModels:
        def __init__(self, api_key):
            self._api_key = api_key

        def generate_content(self, **_kwargs):
            tried.append(self._api_key)
            outcome = behaviour(self._api_key)
            if isinstance(outcome, Exception):
                raise outcome

            class R:
                text = outcome
                candidates = None

            return R()

    class FakeClient:
        def __init__(self, api_key=None, **_k):
            self.models = FakeModels(api_key)

    class FakePart:
        @staticmethod
        def from_text(text):
            return text

        @staticmethod
        def from_bytes(data, mime_type):
            return data

    class FakeConfig:
        def __init__(self, **kwargs):
            self.kwargs = kwargs

    genai = type(sys)("google.genai")
    genai.Client = FakeClient
    types_mod = type(sys)("google.genai.types")
    types_mod.Part = FakePart
    types_mod.GenerateContentConfig = FakeConfig

    google = type(sys)("google")
    google.genai = genai
    monkeypatch.setitem(sys.modules, "google", google)
    monkeypatch.setitem(sys.modules, "google.genai", genai)
    monkeypatch.setitem(sys.modules, "google.genai.types", types_mod)
    return tried


def test_a_429_on_v3_is_answered_by_v2_in_the_same_call(three_keys, monkeypatch):
    """The criterion from the plan: one `complete_json`, two keys tried."""
    monkeypatch.setattr(config, "GEMINI_MIN_INTERVAL_S", 0)

    def behaviour(api_key):
        if api_key == "key-v3":
            return _Rejected()
        return '{"ok": true}'

    tried = _install_fake_sdk(monkeypatch, behaviour)

    out = gemini_client.complete_json("sys", "user", agent="agent8")

    assert out == {"ok": True}
    assert tried == ["key-v3", "key-v2"], "v2 must be tried, not skipped"
    assert gemini_client._cooldown_remaining("v3") > 0
    assert gemini_client._cooldown_remaining("v2") == 0


def test_every_key_exhausted_raises_so_the_caller_falls_through(three_keys, monkeypatch):
    # Groq and Mistral are the next tiers; this must look like a normal failure.
    monkeypatch.setattr(config, "GEMINI_MIN_INTERVAL_S", 0)
    tried = _install_fake_sdk(monkeypatch, lambda _key: _Rejected())

    with pytest.raises(RuntimeError, match="rate limited"):
        gemini_client.complete_json("sys", "user", agent="agent8")

    assert tried == ["key-v3", "key-v2", "key-1"], "all three attempted"
    assert gemini_client.gemini_cooling_down() is True


def test_a_key_already_cooling_is_not_tried_again(three_keys, monkeypatch):
    monkeypatch.setattr(config, "GEMINI_MIN_INTERVAL_S", 0)
    gemini_client._enter_cooldown(60, "v3")
    tried = _install_fake_sdk(monkeypatch, lambda _key: '{"ok": true}')

    gemini_client.complete_json("sys", "user", agent="agent8")

    assert tried == ["key-v2"], "the parked key costs no round trip"


# --- what must NOT rotate ---------------------------------------------------


def test_a_prompt_error_fails_once_instead_of_three_times(three_keys, monkeypatch):
    """
    A bad model id or malformed request fails identically on every key. Retrying
    would triple the latency before the caller reaches Groq, and teach nothing.
    """
    monkeypatch.setattr(config, "GEMINI_MIN_INTERVAL_S", 0)
    tried = _install_fake_sdk(
        monkeypatch,
        lambda _key: ValueError("400 INVALID_ARGUMENT: unexpected model name"),
    )

    with pytest.raises(ValueError):
        gemini_client.complete_json("sys", "user", agent="agent8")

    assert tried == ["key-v3"], "one attempt, not one per key"
    assert gemini_client.gemini_cooling_down() is False, "nothing was rate limited"


def test_a_rejected_key_is_disabled_rather_than_retried_forever(three_keys, monkeypatch):
    monkeypatch.setattr(config, "GEMINI_MIN_INTERVAL_S", 0)

    def behaviour(api_key):
        if api_key == "key-v3":
            return PermissionError("403 PERMISSION_DENIED: API key not valid")
        return '{"ok": true}'

    tried = _install_fake_sdk(monkeypatch, behaviour)

    gemini_client.complete_json("sys", "user", agent="agent8")
    assert tried == ["key-v3", "key-v2"]

    # Second call: the bad key is gone for good, not merely cooling.
    tried.clear()
    gemini_client.complete_json("sys", "user2", agent="agent8")
    assert tried == ["key-v2"]


# --- config.gemini_keys() ---------------------------------------------------


def test_key_order_is_v3_then_v2_then_primary(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY_V3", "c")
    monkeypatch.setenv("GEMINI_API_KEY_V2", "b")
    monkeypatch.setenv("GEMINI_API_KEY", "a")
    monkeypatch.setattr("navi_client.get_navi_client", lambda: "mobile", raising=False)

    assert config.gemini_keys() == [("v3", "c"), ("v2", "b"), ("primary", "a")]


def test_the_same_value_twice_is_one_quota_not_two(monkeypatch):
    # Copy-pasting one key into all three slots is the obvious mistake; trying
    # it three times would burn the retry budget on a key already known spent.
    monkeypatch.setenv("GEMINI_API_KEY_V3", "same")
    monkeypatch.setenv("GEMINI_API_KEY_V2", "same")
    monkeypatch.setenv("GEMINI_API_KEY", "same")
    monkeypatch.setattr("navi_client.get_navi_client", lambda: "mobile", raising=False)

    assert config.gemini_keys() == [("v3", "same")]


def test_only_the_original_key_behaves_exactly_as_before(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY_V3", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY_V2", raising=False)
    monkeypatch.setattr(config, "GEMINI_API_KEY_V3", None)
    monkeypatch.setattr(config, "GEMINI_API_KEY_V2", None)
    monkeypatch.setenv("GEMINI_API_KEY", "only")
    monkeypatch.setattr("navi_client.get_navi_client", lambda: "mobile", raising=False)

    assert config.gemini_keys() == [("primary", "only")]


def test_blank_and_missing_slots_are_dropped(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY_V3", "   ")
    monkeypatch.delenv("GEMINI_API_KEY_V2", raising=False)
    monkeypatch.setattr(config, "GEMINI_API_KEY_V2", None)
    monkeypatch.setenv("GEMINI_API_KEY", "a")
    monkeypatch.setattr("navi_client.get_navi_client", lambda: "mobile", raising=False)

    assert config.gemini_keys() == [("primary", "a")]


def test_no_key_at_all_is_an_empty_list_not_a_crash(monkeypatch):
    for name in ("GEMINI_API_KEY", "GEMINI_API_KEY_V2", "GEMINI_API_KEY_V3"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(config, "GEMINI_API_KEY", None)
    monkeypatch.setattr(config, "GEMINI_API_KEY_V2", None)
    monkeypatch.setattr(config, "GEMINI_API_KEY_V3", None)
    monkeypatch.setattr("navi_client.get_navi_client", lambda: "mobile", raising=False)

    assert config.gemini_keys() == []
    assert gemini_client.gemini_configured_for("agent8") is False
    # And "no key" must not read as "cooling down" — the causes differ and so do
    # the fixes.
    assert gemini_client.gemini_cooling_down() is False

def test_retired_flash_lite_remaps_before_call(monkeypatch):
    monkeypatch.setattr(config, "AGENT5_MODEL_GEMINI", "gemini-2.5-flash-lite")
    assert gemini_client.gemini_model("agent5") == "gemini-2.0-flash"


def test_model_not_found_does_not_enter_429_cooldown():
    """404 / retired model must not park keys for GEMINI_COOLDOWN_AFTER_429_S."""
    assert gemini_client._is_model_not_found_error(
        RuntimeError("404 NOT_FOUND models/gemini-2.5-flash-lite is no longer available")
    )
    assert not gemini_client._is_rate_limit_error(
        RuntimeError("404 NOT_FOUND models/gemini-2.5-flash-lite is no longer available")
    )
    assert not gemini_client._is_model_not_found_error(
        RuntimeError("429 RESOURCE_EXHAUSTED")
    )


# --- one key per agent -------------------------------------------------------
#
# Rotation alone does not raise the ceiling. The three agents run back to back on
# every user turn, so they all reach for the same first key and exhaust it
# together — the log showed three keys entering cooldown inside ONE request:
#
#   [gemini_client] cooling down 14.9s after rate limit (v3)
#   [gemini_client] key v3 unusable, trying v2
#   [gemini_client] cooling down 11.7s after rate limit (v2)
#
# Google's free tier is per project, so three keys are three quotas. Assigning
# one per agent is what stops them competing; rotation goes back to being a
# fallback rather than the normal path.


def test_each_agent_leads_with_its_own_key(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY_V3", "c")
    monkeypatch.setenv("GEMINI_API_KEY_V2", "b")
    monkeypatch.setenv("GEMINI_API_KEY", "a")
    monkeypatch.setenv("AGENT5_GEMINI_KEY", "v3")
    monkeypatch.setenv("AGENT6_GEMINI_KEY", "v2")
    monkeypatch.setenv("AGENT8_GEMINI_KEY", "primary")
    monkeypatch.setattr("navi_client.get_navi_client", lambda: "mobile", raising=False)

    assert config.gemini_keys(agent="agent5")[0][0] == "v3"
    assert config.gemini_keys(agent="agent6")[0][0] == "v2"
    assert config.gemini_keys(agent="agent8")[0][0] == "primary"


def test_the_others_stay_behind_as_fallback(monkeypatch):
    """
    Assigned is a PREFERENCE, not an exclusive. A busy key must not take an agent
    offline while two others sit idle — that would trade one problem for a worse
    one.
    """
    monkeypatch.setenv("GEMINI_API_KEY_V3", "c")
    monkeypatch.setenv("GEMINI_API_KEY_V2", "b")
    monkeypatch.setenv("GEMINI_API_KEY", "a")
    monkeypatch.setenv("AGENT6_GEMINI_KEY", "v2")
    monkeypatch.setattr("navi_client.get_navi_client", lambda: "mobile", raising=False)

    labels = [label for label, _ in config.gemini_keys(agent="agent6")]
    assert labels == ["v2", "v3", "primary"]
    assert len(labels) == 3, "no key is dropped by having a preference"


def test_an_assigned_key_in_cooldown_still_falls_through(monkeypatch, three_keys):
    monkeypatch.setattr(
        config, "gemini_keys", lambda client=None, agent=None: list(THREE_KEYS)
    )
    gemini_client._enter_cooldown(60, "v3")

    assert gemini_client.gemini_configured_for("agent5") is True
    assert [label for label, _ in gemini_client._available_keys("agent5")] == [
        "v2",
        "primary",
    ]


def test_a_typo_in_the_env_is_not_an_outage(monkeypatch):
    # Failing loudly on a cosmetic mistake would take the agent down for nothing.
    monkeypatch.setenv("GEMINI_API_KEY_V3", "c")
    monkeypatch.setenv("GEMINI_API_KEY", "a")
    monkeypatch.setenv("AGENT5_GEMINI_KEY", "V-THREE")
    monkeypatch.setattr("navi_client.get_navi_client", lambda: "mobile", raising=False)

    labels = [label for label, _ in config.gemini_keys(agent="agent5")]
    assert labels[0] == "v3", "unknown label falls back to the default order"


def test_no_assignment_is_the_default_order(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY_V3", "c")
    monkeypatch.setenv("GEMINI_API_KEY", "a")
    monkeypatch.delenv("AGENT5_GEMINI_KEY", raising=False)
    monkeypatch.setattr("navi_client.get_navi_client", lambda: "mobile", raising=False)

    assert config.gemini_keys(agent="agent5")[0][0] == "v3"
    assert config.gemini_keys(agent=None)[0][0] == "v3"
