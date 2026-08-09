"""
One way to construct a Mistral client.

WHY THIS FILE EXISTS. Four modules built a client four different ways:

    routers/chat.py        from mistralai.client import Mistral
    browser_planner.py     from mistralai.client import Mistral
    Agent5/agent5.py       try mistralai.client / except mistralai
    Agent6/analyzer.py     try mistralai.client / except mistralai.client.sdk

Three of those spellings disagree about where `Mistral` lives, and the
disagreement is invisible until the SDK layout changes under them. The installed
`mistralai` is a NAMESPACE package — it ships `azure/ client/ extra/ gcp/` and no
`__init__.py` — so `from mistralai import Mistral` raises ImportError today. That
made Agent 5's fallback dead code that looked like insurance.

An ImportError here is indistinguishable from a model outage at the call sites:
`routers/chat.py` catches broadly and emits an `error` SSE event, and
`browser_planner.py` degrades to an `ask`. So the failure this file prevents is
not a crash, it is a week spent debugging a "flaky model".

WHY THE IMPORT IS LAZY. `Agent6/analyzer.py` imports at module scope, and
`agent6_runtime.load()` imports analyzer. A hard import there turns a missing SDK
into a 503 on the whole analyze route rather than an error on the one call that
needed a model. Importing inside `make_client` keeps the cost where it belongs.

WHY IT TAKES A KEY INSTEAD OF READING CONFIG. Three callers have three different
key provenances — `backends/.env` via `config.MISTRAL_API_KEY`, `Agent5/.env` via
a bare `load_dotenv()`, and `Agent6/config.get_mistral_api_key()`. More
importantly, `import config` from here would be ambiguous: Agent 6 has its own
`config` module and `agent6_runtime` swaps `sys.modules["config"]` while loading.
Taking the key as an argument keeps this file free of that collision entirely.

WHY THERE IS A CONCURRENCY GATE. Six agents share one Mistral workspace, and two
of them are fired deliberately at the same moment: `NaviBrowserAgent.start()`
kicks off Agent 6's page analysis without awaiting it and enters the planner loop
immediately. Add a user typing in the dock and four or five large-model calls are
in flight at once — which is what produced

    SDKError: Status 429. Body: {"message":"Rate limit exceeded"}

Rate limits are per WORKSPACE, not per key, so giving each agent its own key does
not raise the ceiling; not firing them simultaneously does. The gate turns a
burst into a short queue.

It wraps `chat.complete` transparently, so no call site has to remember it — the
six agents that use `complete` are covered by construction. Streaming is the one
case that cannot be wrapped this way: `chat.stream` returns a generator consumed
long after the call returns, so the slot has to be held across the ITERATION.
`routers/chat.py` uses `mistral_slot()` directly for that.
"""

import contextlib
import os
import threading

# Resolved once. The import cost is small but the search order is the thing worth
# not repeating, and a module-level cache keeps it in one place.
_MISTRAL_CLASS = None

# In the order they actually work against the installed SDK. `mistralai` itself
# is last and is expected to fail on a namespace-package install; it is kept so a
# future flattened layout does not need a code change here.
_IMPORT_CANDIDATES = (
    "mistralai.client",
    "mistralai.client.sdk",
    "mistralai",
)


def _load_mistral_class():
    """The `Mistral` class, from wherever this install actually keeps it."""
    global _MISTRAL_CLASS
    if _MISTRAL_CLASS is not None:
        return _MISTRAL_CLASS

    attempts = []
    for module_name in _IMPORT_CANDIDATES:
        try:
            module = __import__(module_name, fromlist=["Mistral"])
            _MISTRAL_CLASS = getattr(module, "Mistral")
            return _MISTRAL_CLASS
        except (ImportError, AttributeError) as exc:
            attempts.append(f"{module_name}: {type(exc).__name__}: {exc}")

    # Naming every path tried, because the whole point of this module is that
    # "the SDK moved" should never again look like "the model is down".
    raise RuntimeError(
        "The mistralai SDK is installed but `Mistral` was not found. Tried:\n  "
        + "\n  ".join(attempts)
    )


# How many Mistral calls may be in flight across the whole process.
#
# Two, not one: the pipeline is genuinely parallel by design (Agent 6 alongside
# the planner) and serialising it completely would add a page-analysis round trip
# to the front of every task. Two keeps the deliberate parallelism and removes
# the accidental pile-up.
#
# Read from the environment rather than `config`, because importing config here
# is ambiguous — see the module docstring.
def _int_env(name, default):
    try:
        value = int(os.getenv(name, "") or default)
    except (TypeError, ValueError):
        return default
    return max(1, value)


MAX_CONCURRENCY = _int_env("MISTRAL_MAX_CONCURRENCY", 2)

# How long a call will wait for a slot before giving up. Generous, because the
# queue is the point — but bounded, so a leaked slot surfaces as a clear error
# instead of a hung request. `browser_planner` turns any exception into a
# retryable `type:"error"`, so a timeout here degrades the way an outage does.
QUEUE_TIMEOUT_S = _int_env("MISTRAL_QUEUE_TIMEOUT_S", 60)

_slots = threading.BoundedSemaphore(MAX_CONCURRENCY)


@contextlib.contextmanager
def mistral_slot():
    """
    Hold one of the workspace's concurrent-call slots.

    Used directly only for streaming, where the slot must be held for as long as
    the generator is being consumed. Every non-streaming call goes through the
    wrapper below and never has to think about it.
    """
    if not _slots.acquire(timeout=QUEUE_TIMEOUT_S):
        raise RuntimeError(
            f"Timed out after {QUEUE_TIMEOUT_S}s waiting for a Mistral slot "
            f"(MISTRAL_MAX_CONCURRENCY={MAX_CONCURRENCY})"
        )
    try:
        yield
    finally:
        _slots.release()


class _GatedChat:
    """`chat`, with `complete` queued. Everything else passes straight through."""

    def __init__(self, chat):
        self._chat = chat

    def complete(self, *args, **kwargs):
        with mistral_slot():
            return self._chat.complete(*args, **kwargs)

    def __getattr__(self, name):
        # `stream` lands here deliberately: it cannot be gated by wrapping the
        # call, because the work happens while the caller iterates. See
        # `mistral_slot` and its one user in routers/chat.py.
        return getattr(self._chat, name)


class _GatedClient:
    """
    The SDK client, with the concurrency gate applied to completions.

    A proxy rather than a subclass: the SDK's class layout has already moved once
    (see `_IMPORT_CANDIDATES`), and inheriting from a class whose location is
    uncertain is how this file would break again.
    """

    def __init__(self, client):
        self._client = client
        self.chat = _GatedChat(client.chat)

    def __getattr__(self, name):
        return getattr(self._client, name)


# Which env var holds each agent's key. Every slot falls back to the shared
# `MISTRAL_API_KEY`, so a deployment that sets only that one is unchanged.
#
# THIS LIVES HERE, NOT IN `config`, for the same reason the rest of this file
# does: Agent 6 has its own `config` module and `agent6_runtime` swaps
# `sys.modules["config"]` while loading, so `import config` from inside an agent
# resolves to different things depending on who imported first. Every agent
# already imports THIS module to build a client, which makes it the one place
# all six can share without that ambiguity. `backends/config.get_agent_key`
# delegates here so there is a single implementation.
_AGENT_KEY_ENV = {
    "agent3": "AGENT3_API_KEY",
    "agent4": "AGENT4_API_KEY",
    "agent5": "AGENT5_API_KEY",
    "agent6": "AGENT6_API_KEY",
    "agent8": "AGENT8_API_KEY",
    "chat": "CHAT_API_KEY",
}

# Extension pool — separate workspace from mobile. Falls back to EXT_MISTRAL then
# the mobile slot / shared key so a half-configured deploy still boots.
_EXT_AGENT_KEY_ENV = {
    "agent3": "EXT_AGENT3_API_KEY",
    "agent4": "EXT_AGENT4_API_KEY",
    "agent5": "EXT_AGENT5_API_KEY",
    "agent6": "EXT_AGENT6_API_KEY",
    "agent8": "EXT_AGENT8_API_KEY",
    "chat": "EXT_CHAT_API_KEY",
}


def agent_key(slot, client=None):
    """
    The API key for one agent, falling back to the shared `MISTRAL_API_KEY`.

    When `client` is "extension" (or request context says so), prefer EXT_* keys
    so the web extension does not burn the mobile quota.

    NEVER LOG THE RETURN VALUE — log the slot name.
    """
    who = client
    if who is None:
        try:
            from navi_client import get_navi_client

            who = get_navi_client()
        except Exception:  # noqa: BLE001
            who = "mobile"
    who = (who or "mobile").lower()

    if who == "extension":
        ext_name = _EXT_AGENT_KEY_ENV.get(slot)
        if ext_name:
            specific = os.getenv(ext_name)
            if specific and specific.strip():
                return specific
        shared_ext = os.getenv("EXT_MISTRAL_API_KEY")
        if shared_ext and shared_ext.strip():
            return shared_ext
        # Fall through to mobile keys if extension pool is empty.

    env_name = _AGENT_KEY_ENV.get(slot)
    if env_name:
        specific = os.getenv(env_name)
        if specific and specific.strip():
            return specific
    return os.getenv("MISTRAL_API_KEY")


def make_client(api_key):
    """
    A Mistral client, or a RuntimeError that says which of the two things is wrong.

    Deliberately does NOT apply `config._looks_configured`: whether a placeholder
    key counts as configured is already decided by `config.missing_keys()`, and a
    second, slightly different answer here is how /health and the routes end up
    disagreeing about whether the backend works.
    """
    if not api_key or not str(api_key).strip():
        raise RuntimeError("MISTRAL_API_KEY is not configured")
    return _GatedClient(_load_mistral_class()(api_key=api_key))
