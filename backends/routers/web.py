"""
Website analysis (Agent 6).

Kept behind the same auth as everything else: the target URL and the intent
behind it are as revealing as the chat message that produced them.

TWO WAYS IN, AND THE FIRST ONE IS THE POINT.

    html supplied   the app's own WebView already rendered the page, so the
                    markup comes up with the request. No server-side browser, no
                    second fetch, and — the part that matters — the page as the
                    USER sees it: signed in, with their basket, their booking,
                    their account. A server-side Chromium sees a login wall.

    html absent     fall back to Playwright, for a URL nobody is looking at yet.
                    Optional: a deployment without browser binaries degrades to a
                    clear 503 on this path only, while the WebView path keeps
                    working.

WHAT THE CLIENT MUST DO FIRST. Redact. `pageRedaction.js` strips script, style,
input values, password fields and card fields before any markup leaves the
device, and it is the reason this route is acceptable at all. The server cannot
verify that happened, so it also refuses anything implausibly large and never
logs the body.
"""

from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

import agent6_runtime
from auth import AuthenticatedUser, current_user
from url_guard import UnsafeUrl, assert_fetchable

router = APIRouter(prefix="/api/v1", tags=["web"])

# A redacted page is a few hundred kilobytes at most. Past this something has
# gone wrong — the redaction was skipped, or this is not a page at all — and
# forwarding it would burn the model's context for nothing.
MAX_HTML_CHARS = 600_000


class AnalyzeRequest(BaseModel):
    url: str
    user_intent: Optional[str] = None
    # Redacted markup from the caller's own WebView. When present the server does
    # not fetch anything.
    html: Optional[str] = Field(default=None)


def _agent6():
    """Agent 6, or a 503 naming what is actually wrong."""
    modules = agent6_runtime.load()
    if modules is None:
        raise HTTPException(
            status_code=503,
            detail=(
                "Web analysis is not available on this deployment: "
                f"{agent6_runtime.availability().get('error')}"
            ),
        )
    return modules


def _refuse_unanalysable(agent6: Any, url: str, extracted: Any) -> None:
    """
    422 for a page with nothing in it — never 502.

    THE THREE 502s IN THE LOG CAME FROM HERE, or rather from the absence of it.
    A single-page app answers a snapshot the moment its script is up, which is
    before its DOM has anything in it, so the first analyses of fnac.com carried
    a bare `<div id="root">`. `analyze_content` refused that payload — correctly,
    with no model call — and the refusal landed in the same `except Exception`
    as a genuine provider outage, which reported 502 Bad Gateway about an
    upstream nobody had contacted.

    THE COST WAS NOT THE STATUS, IT WAS WHAT THE STATUS MADE THE DEVICE DO.
    `naviApi` treats 5xx as retryable and 4xx as permanent, so each refusal was
    re-sent twice more before being given up on — the three identical lines in
    the log are one analysis, tried three times, that could never have
    succeeded. And it still cost one of the four analyses `analysisPolicy`
    allows per session, which is why `has_analysis: False` runs through those
    traces.

    The `detail` is a dict, not a sentence: the device has to branch on this, and
    matching French prose would break the first time it is reworded.
    """
    check = getattr(agent6, "admission_error", None)
    if not callable(check):
        # An Agent 6 that predates the predicate. Leave the old path alone rather
        # than guessing — `analyze_content` still refuses, just less legibly.
        return
    refusal = check(url, extracted)
    if refusal is None:
        return
    print("[agent6] refused", {"code": refusal.get("code"), "url": str(url)[:80]})
    raise HTTPException(status_code=422, detail=refusal)


@router.post("/web/analyze")
async def analyze_site(
    payload: AnalyzeRequest,
    user: AuthenticatedUser = Depends(current_user),
) -> dict[str, Any]:
    agent6 = _agent6()
    analyze_content, parse_html = agent6.analyze_content, agent6.parse_html

    if payload.html is not None:
        if len(payload.html) > MAX_HTML_CHARS:
            raise HTTPException(
                status_code=413,
                detail=f"Page markup exceeds {MAX_HTML_CHARS} characters after redaction",
            )
        # `url` is context for the analysis prompt here, not something to fetch,
        # so it is not run through the SSRF guard — nothing is dereferenced.
        try:
            extracted = parse_html(payload.html)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(
                status_code=502, detail=f"Could not read the supplied page: {exc}"
            )

        _refuse_unanalysable(agent6, payload.url, extracted)

        try:
            result = analyze_content(payload.url, extracted, payload.user_intent)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(
                status_code=502, detail=f"Could not analyse the supplied page: {exc}"
            )
        return _as_dict(result)

    # No markup supplied, so the server is about to fetch a URL the client chose.
    # That reaches things the client cannot: the cloud metadata endpoint, the
    # private subnet, localhost. Requiring a signed-in caller does not mitigate
    # it — the attacker is the caller. Validate before fetching, always.
    try:
        target = assert_fetchable(payload.url)
    except UnsafeUrl as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    fetch_rendered_html = agent6_runtime.load_fetcher()
    if fetch_rendered_html is None:
        raise HTTPException(
            status_code=503,
            detail=(
                "Fetching a page server-side needs Playwright and its browsers "
                "(pip install -r requirements.txt && playwright install chromium). "
                "Send the page markup instead and no browser is needed."
            ),
        )

    try:
        # Async, and previously never awaited — which returned a coroutine into
        # BeautifulSoup and failed with something unrelated to the real cause.
        html = await fetch_rendered_html(target)
        extracted = parse_html(html)
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"Could not fetch {target}: {exc}")

    _refuse_unanalysable(agent6, target, extracted)

    try:
        result = analyze_content(target, extracted, payload.user_intent)
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"Could not analyse {target}: {exc}")

    return _as_dict(result)


class AdaptRequest(BaseModel):
    """A page the user has asked to have adapted, plus its markup."""

    url: str
    html: Optional[str] = None
    # Ranked blocks from CLUTTER_MAP_SCRIPT — selectors the model may choose.
    clutter_map: Optional[list[dict[str, Any]]] = None
    # Carousel, footer, address, reading-root candidates for siteRules.
    feature_map: Optional[list[dict[str, Any]]] = None
    # Client profile fingerprint — aligns server prompt with on-device CSS.
    capabilities: Optional[list[dict[str, Any]]] = None
    tokens: Optional[dict[str, Any]] = None


@router.post("/web/adapt")
async def adapt_site(
    payload: AdaptRequest,
    user: AuthenticatedUser = Depends(current_user),
) -> dict[str, Any]:
    """
    Rewrite this page around the person reading it.

    ALWAYS ASKED FOR, NEVER AUTOMATIC. The client calls this from a button. A
    page that rearranges itself unbidden is disorienting for exactly the user
    this feature is for, and there is no undo for surprise.

    MARKUP ONLY — no URL fetching, unlike `/web/analyze`. The page the user is
    looking at is the one to adapt, and it is already on their device: signed
    in, with their content. A server-side fetch would adapt a logged-out copy
    and would need the SSRF guard for nothing.
    """
    import database
    import page_adapter

    if payload.html is None:
        raise HTTPException(
            status_code=400,
            detail="Send the page markup — this route never fetches a URL itself.",
        )
    if len(payload.html) > MAX_HTML_CHARS:
        raise HTTPException(
            status_code=413,
            detail=f"Page markup exceeds {MAX_HTML_CHARS} characters after redaction",
        )

    agent6 = _agent6()
    try:
        structure = agent6.parse_html(payload.html)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"Could not read the supplied page: {exc}")

    # The whole point: the same profile that adapts the app's own interface.
    profile = database.fetch_profile(user.user_id) or {}
    caps = database.get_capabilities(user.user_id)
    profile = {**profile, "capabilities": caps}
    # Client may send capabilities: [] before device seed — must not wipe DB.
    if payload.capabilities:
        profile = {**profile, "capabilities": payload.capabilities}
    if payload.tokens:
        profile = {
            **profile,
            "adaptation": {**(profile.get("adaptation") or {}), **payload.tokens},
        }

    adaptation = page_adapter.adapt_page(
        payload.url,
        structure,
        profile,
        clutter_map=payload.clutter_map,
        feature_map=payload.feature_map,
    )

    # Never the page's text back to the caller — they already have it. Only what
    # to change about it.
    site_keys = list((adaptation.get("siteRules") or {}).keys())
    print(
        "[page_adapter] done",
        {
            "hides": len(adaptation["elementsToHideSelectors"]),
            "css_chars": len(adaptation["cssOverrides"]),
            "level": adaptation["readingLevel"],
            "map_blocks": len(payload.clutter_map or []),
            "feature_blocks": len(payload.feature_map or []),
            "site_rules_keys": site_keys,
        },
    )
    return adaptation


def _as_dict(result: Any) -> dict[str, Any]:
    """`analyze_content` returns a Pydantic model; the route contract is a dict."""
    if hasattr(result, "model_dump"):
        return result.model_dump(mode="json")
    return dict(result)
