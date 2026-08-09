"""
One place decides where the mistralai SDK keeps `Mistral`.

WHY THIS TEST IS MOSTLY A GREP. The bug it guards against is not a wrong result,
it is a wrong IMPORT — and a wrong import in these modules does not look like an
import error to anyone. `routers/chat.py` catches broadly and emits an `error`
SSE event; `browser_planner.py` degrades to an `ask`. Both are indistinguishable
from the model being down, so the failure mode is a week of debugging a "flaky
model" that was never called.

The installed `mistralai` is a namespace package (no `__init__.py`), so
`from mistralai import Mistral` raises ImportError. Agent 5 shipped exactly that
as its "fallback", which meant the insurance was dead code. The only durable fix
is that no module outside `mistral_client.py` names the SDK at all.
"""

import os
import re
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from mistral_client import _load_mistral_class, make_client  # noqa: E402

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Every module in the unified backend that talks to Mistral. Agent8/ is absent on
# purpose: backends/.env states it is not part of this backend, and pulling
# backends/ onto its sys.path would make that false.
MODULES_THAT_CALL_MISTRAL = [
    "routers/chat.py",
    "browser_planner.py",
    "Agent3/agent3.py",
    "Agent4/llm.py",
    "Agent5/agent5.py",
    "Agent6/analyzer.py",
]

# Matches a real import statement, not the word appearing in a comment or a
# docstring — those files explain the history in prose and must stay free to.
SDK_IMPORT = re.compile(r"^\s*(?:from\s+mistralai[\w.]*\s+import|import\s+mistralai)", re.M)


def test_mistral_class_resolves_against_the_installed_sdk():
    """The search order finds a real class, whatever layout is installed."""
    cls = _load_mistral_class()
    assert cls is not None
    assert cls.__name__ == "Mistral"


def test_client_has_the_surface_the_callers_use():
    """Every caller reaches for `.chat.complete`; chat.py also uses `.chat.stream`."""
    client = make_client("sk-not-a-real-key")
    assert hasattr(client.chat, "complete")
    assert hasattr(client.chat, "stream")


@pytest.mark.parametrize("api_key", ["", None, "   "])
def test_absent_key_is_a_clear_error_not_a_late_401(api_key):
    with pytest.raises(RuntimeError, match="MISTRAL_API_KEY"):
        make_client(api_key)


@pytest.mark.parametrize("relative_path", MODULES_THAT_CALL_MISTRAL)
def test_no_module_imports_the_sdk_directly(relative_path):
    """
    The assertion that actually prevents the four spellings coming back.

    A new caller that writes its own `from mistralai... import Mistral` fails
    here, which is the only moment anyone would notice before production.
    """
    path = os.path.join(BACKENDS_DIR, relative_path)
    with open(path, encoding="utf-8") as handle:
        source = handle.read()

    offenders = SDK_IMPORT.findall(source)
    assert not offenders, (
        f"{relative_path} imports the mistralai SDK directly. "
        f"Use `from mistral_client import make_client` instead — see "
        f"backends/mistral_client.py for why."
    )
    assert "mistral_client" in source, (
        f"{relative_path} is listed as a Mistral caller but never imports the "
        f"shared helper. Either wire it up or drop it from this list."
    )
