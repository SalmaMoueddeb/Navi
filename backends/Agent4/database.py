"""
Agent 4's persistence, delegating to the one Supabase layer.

WHY THIS DOES NOT OPEN ITS OWN CLIENT. Two Supabase clients in one process means
two connection pools, two service-role keys in memory and two places to fix when
the schema moves. Everything here goes through `backends/database.py`.

WHY IT LOADS THAT MODULE BY PATH. Both files are named `database.py`, and
`backends/` is on `sys.path` ahead of `Agent4/`. A plain `import database` from
here would resolve to whichever got imported first — usually the unified one,
which has no `upsert_profile`, producing an ImportError that looks like a missing
file rather than a name collision. Loading it explicitly removes the ambiguity in
both run modes: standalone `Agent4/main.py`, and in-process via
`backends/profiling.py`.

WHERE THE MERGE STATE LIVES. In `metadata.agent4_profile`, not in a column of
its own. The schema has no `profile` column, and `backends/database.py` already
established `metadata` as the home for backend-internal state precisely so that
adding a signal never requires a migration.

WHAT `adaptation` STILL MEANS. The UI adaptation in force, and nothing else. A
generated TaskBundle is not that, so `save_adaptation` puts it in
`metadata.generated_tasks`. Writing a task list into the `adaptation` column
would be read by the mobile app as a set of UI tokens and would corrupt the
interface of every user it ran for.
"""

import importlib.util
import os
import sys
from typing import Any, Optional

_UNIFIED_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "database.py"
)
_MODULE_NAME = "navi_unified_database"


def _unified():
    """The shared Supabase layer, imported once under an unambiguous name."""
    if _MODULE_NAME in sys.modules:
        return sys.modules[_MODULE_NAME]

    spec = importlib.util.spec_from_file_location(_MODULE_NAME, _UNIFIED_PATH)
    if spec is None or spec.loader is None:
        raise ImportError(f"could not load the unified database layer from {_UNIFIED_PATH}")

    module = importlib.util.module_from_spec(spec)
    # Registered before exec so a circular import inside it resolves.
    sys.modules[_MODULE_NAME] = module
    spec.loader.exec_module(module)
    return module


PROFILE_KEY = "agent4_profile"
TASKS_KEY = "generated_tasks"


def fetch_profile(user_id: str) -> Optional[dict]:
    """
    Agent 4's merge state, or None for a user who has never been profiled.

    Deliberately a different contract from the unified `fetch_profile`, which
    returns the whole row: this returns what `CurrentProfile.model_validate`
    expects. None matters — it is how `main.py` and `profiling.py` know to build
    a fresh `CurrentProfile` rather than validating an empty dict and failing.
    """
    row = _unified().fetch_profile(user_id)
    if not row:
        return None
    stored = (row.get("metadata") or {}).get(PROFILE_KEY)
    return stored if isinstance(stored, dict) and stored else None


def upsert_profile(user_id: str, profile: dict[str, Any]) -> None:
    """Merge into metadata rather than replacing it, or this would delete the
    pending proposal and the refusal history living alongside."""
    unified = _unified()
    row = unified.ensure_profile(user_id)
    metadata = dict(row.get("metadata") or {})
    metadata[PROFILE_KEY] = profile
    unified.update_profile_fields(user_id, {"metadata": metadata})


def save_adaptation(user_id: str, tasks: dict[str, Any]) -> None:
    """
    Persist a generated TaskBundle.

    Named `save_adaptation` because `Agent4/main.py` imports that name, but it
    does NOT touch the `adaptation` column — see the module docstring.
    """
    unified = _unified()
    row = unified.ensure_profile(user_id)
    metadata = dict(row.get("metadata") or {})
    metadata[TASKS_KEY] = tasks
    unified.update_profile_fields(user_id, {"metadata": metadata})
