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
"""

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
    return _load_mistral_class()(api_key=api_key)
