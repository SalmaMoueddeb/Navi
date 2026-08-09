"""
Importing Agent 6 into the unified process.

THE SAME COLLISION AS AGENT 4, with a different cast. Agent 6 imports `config`
and `models` by bare name, and both already exist in this process:

    config   Agent6/config.py  (Mistral key, browser timeout)
             backends/config.py (Supabase, CORS, thresholds)
    models   Agent6/models.py  (AnalyzeResponse, PageStructure)
             Agent4/models.py  (NormalizedSignal, CurrentProfile)

`backends/config.py` is imported before any route runs, so `from config import
get_mistral_api_key` inside `Agent6/analyzer.py` resolved to the unified config
and raised ImportError. The route caught it and returned 503 "web analysis is not
available on this deployment" — which read as a missing dependency for as long as
the route has existed, when the dependency was there all along and the import was
simply finding the wrong file.

WHAT IS SEPARATED HERE. `parse_html` and `analyze_content` load together (they
need only BeautifulSoup and Mistral), while `fetch_rendered_html` is probed
separately because it needs Playwright's browser binaries. A deployment without
Chromium keeps full use of the path where the app supplies the markup.
"""

import os
import sys
import threading
from typing import Any, Callable, Optional

AGENT6_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "Agent6")

_COLLIDING = ("config", "models", "scraper", "analyzer")

_lock = threading.Lock()
_loaded: Optional["Agent6Modules"] = None
_failure: Optional[str] = None


class Agent6Modules:
    def __init__(
        self,
        parse_html: Callable,
        analyze_content: Callable,
        admission_error: Optional[Callable] = None,
    ):
        self.parse_html = parse_html
        self.analyze_content = analyze_content
        # Why a payload cannot be analysed, asked BEFORE `analyze_content` so the
        # route can answer 422 instead of catching the refusal among genuine
        # upstream failures and calling all of them 502. Optional so an older
        # Agent 6 without it still loads — the route falls back to the old
        # behaviour rather than failing to import.
        self.admission_error = admission_error


def _clear(names) -> dict[str, Any]:
    saved: dict[str, Any] = {}
    for key in list(sys.modules):
        if key in names or any(key.startswith(f"{n}.") for n in names):
            saved[key] = sys.modules.pop(key)
    return saved


def _restore(saved: dict[str, Any], names) -> None:
    for key in list(sys.modules):
        if key in names or any(key.startswith(f"{n}.") for n in names):
            del sys.modules[key]
    sys.modules.update(saved)


def load() -> Optional[Agent6Modules]:
    """
    Agent 6's page parser and analyser, or None with the reason remembered.

    Probed once. Retrying a failing import on every request would turn a
    configuration problem into a per-request cost.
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
        sys.path.insert(0, AGENT6_DIR)
        try:
            import analyzer  # noqa: PLC0415
            from analyzer import analyze_content  # noqa: PLC0415
            from scraper import parse_html  # noqa: PLC0415

            _loaded = Agent6Modules(
                parse_html=parse_html,
                analyze_content=analyze_content,
                admission_error=getattr(analyzer, "admission_error", None),
            )
            return _loaded
        except Exception as exc:  # noqa: BLE001
            _failure = f"{type(exc).__name__}: {exc}"
            print(f"[agent6] unavailable: {_failure}")
            return None
        finally:
            if AGENT6_DIR in sys.path:
                sys.path.remove(AGENT6_DIR)
            _restore(saved, _COLLIDING)


def load_fetcher() -> Optional[Callable]:
    """
    `fetch_rendered_html`, or None when Playwright is not installed.

    Kept apart from `load()` so the WebView path never depends on a browser
    being present on the server.
    """
    saved = _clear(_COLLIDING)
    sys.path.insert(0, AGENT6_DIR)
    try:
        import playwright.async_api  # noqa: F401, PLC0415

        from scraper import fetch_rendered_html  # noqa: PLC0415

        return fetch_rendered_html
    except Exception as exc:  # noqa: BLE001
        print(f"[agent6] server-side fetching unavailable: {type(exc).__name__}: {exc}")
        return None
    finally:
        if AGENT6_DIR in sys.path:
            sys.path.remove(AGENT6_DIR)
        _restore(saved, _COLLIDING)


def availability() -> dict[str, Any]:
    """What `/health` reports: analysis and fetching are separately usable."""
    modules = load()
    return {
        "available": modules is not None,
        "error": _failure,
        "server_side_fetch": load_fetcher() is not None,
    }
