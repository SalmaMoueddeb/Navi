"""
Importing Agent 4 into a process that already contains Agents 5 and 6.

THE PROBLEM. Four directories in this backend contain modules with identical
bare names, and every agent imports its own by that bare name:

    schemas   Agent4/schemas.py   and  Agent5/schemas.py
    models    Agent4/models.py    and  Agent6/models.py
    parsers   Agent4/parsers/     and  backends/parsers/
    database  Agent4/database.py  and  backends/database.py

`sys.modules` is keyed by name, so the first import of `schemas` wins for the
lifetime of the process. Putting `Agent4/` on `sys.path` next to the others would
mean whichever agent ran first quietly poisoned the other: a chat request would
import Agent 5's `schemas`, and Agent 4's `normalize` would then fail looking for
`EvidenceSourcesPayload` inside it — or the reverse, and Agent 5 would stop being
able to classify a web task. Either way it presents as a missing attribute
somewhere far from the cause.

THE FIX. Load Agent 4 exactly once, inside a window where the colliding names are
temporarily cleared and `Agent4/` is first on the path, then put `sys.modules`
back as it was. Agent 4's modules bind their dependencies at import time, so once
loaded they keep working against their own `models` and `schemas` no matter what
those names point to afterwards.

WHY NOT JUST MAKE AGENT 4 A PACKAGE. Relative imports would be the right fix in a
greenfield tree, but `Agent4/main.py` and its six test files all import by bare
name and run with `Agent4/` as their working directory. Converting them is a
larger, riskier change than containing the problem here, and this module is the
only place that needs to know.
"""

import os
import sys
import threading
from typing import Any, Optional

AGENT4_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "Agent4")

# Top-level names Agent 4 owns that something else in this process also owns.
_COLLIDING = ("models", "schemas", "validation", "engine", "normalize", "output", "parsers", "llm")

_lock = threading.Lock()
_loaded: Optional["Agent4Modules"] = None
_failure: Optional[str] = None


class Agent4Modules:
    """The handful of Agent 4 entry points the unified backend actually uses."""

    def __init__(self, models, schemas, engine, normalize, output, validation, database):
        self.models = models
        self.schemas = schemas
        self.engine = engine
        self.normalize = normalize
        self.output = output
        self.validation = validation
        self.database = database


def _clear(names) -> dict[str, Any]:
    """Remove the colliding names (and any submodules) and hand back what was there."""
    saved: dict[str, Any] = {}
    for key in list(sys.modules):
        if key in names or any(key.startswith(f"{n}.") for n in names):
            saved[key] = sys.modules.pop(key)
    return saved


def _restore(saved: dict[str, Any], names) -> None:
    """Drop Agent 4's copies from the shared namespace, then put back the originals."""
    for key in list(sys.modules):
        if key in names or any(key.startswith(f"{n}.") for n in names):
            del sys.modules[key]
    sys.modules.update(saved)


def load() -> Optional[Agent4Modules]:
    """
    Agent 4's modules, or None if it cannot be loaded here.

    Returns None rather than raising: an incomplete Agent 4 must degrade the
    profiling to the rule-based path, not take down the routes that receive
    evidence. The reason is remembered so `/health` can report it once instead of
    retrying a failing import on every request.
    """
    global _loaded, _failure

    if _loaded is not None:
        return _loaded
    if _failure is not None:
        return None

    with _lock:
        if _loaded is not None:
            return _loaded
        if _failure is not None:
            return None

        saved = _clear(_COLLIDING)
        sys.path.insert(0, AGENT4_DIR)
        try:
            import engine  # noqa: PLC0415
            import models  # noqa: PLC0415
            import normalize  # noqa: PLC0415
            import output  # noqa: PLC0415
            import schemas  # noqa: PLC0415
            import validation  # noqa: PLC0415

            # Loaded by path inside itself, so it needs no aliasing here.
            import importlib.util  # noqa: PLC0415

            spec = importlib.util.spec_from_file_location(
                "agent4_database", os.path.join(AGENT4_DIR, "database.py")
            )
            database = importlib.util.module_from_spec(spec)
            sys.modules["agent4_database"] = database
            spec.loader.exec_module(database)

            _loaded = Agent4Modules(
                models=models,
                schemas=schemas,
                engine=engine,
                normalize=normalize,
                output=output,
                validation=validation,
                database=database,
            )
            return _loaded
        except Exception as exc:  # noqa: BLE001
            _failure = f"{type(exc).__name__}: {exc}"
            print(f"[agent4] unavailable, falling back to rule-based adaptation: {_failure}")
            return None
        finally:
            if AGENT4_DIR in sys.path:
                sys.path.remove(AGENT4_DIR)
            _restore(saved, _COLLIDING)


def availability() -> dict[str, Any]:
    """What `/health` reports. Probes once; never lies about a broken import."""
    modules = load()
    return {
        "available": modules is not None,
        "error": _failure,
    }
