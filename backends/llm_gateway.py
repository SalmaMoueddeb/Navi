"""
NAVI — centralized LLM Gateway.

Phase 9 of the architecture migration. Agents call `gateway.complete(...)`
instead of knowing whether Gemini, OpenRouter, Groq, or Mistral is available.

This module wraps `llm_chain` and owns:
  - provider selection (per-agent order)
  - observability (ProviderState snapshots)
  - a single entry point for JSON completions

Rate limits, key rotation, and cooldowns remain in the provider clients
(gemini_client / openrouter_client / …); the gateway coordinates which
provider is attempted and records circuit-breaker-style availability.
"""

from __future__ import annotations

import time
from typing import Any, Optional

import llm_chain

# Soft circuit breaker: after N consecutive failures for a provider name,
# skip it for COOLDOWN_S seconds across all agents.
_FAILURES: dict[str, int] = {}
_COOLDOWN_UNTIL: dict[str, float] = {}
FAILURE_THRESHOLD = 3
COOLDOWN_S = 45.0


def _provider_available(name: str) -> bool:
    until = _COOLDOWN_UNTIL.get(name, 0.0)
    if until and time.time() < until:
        return False
    return True


def _record_success(name: str) -> None:
    _FAILURES[name] = 0
    _COOLDOWN_UNTIL.pop(name, None)


def _record_failure(name: str) -> None:
    count = _FAILURES.get(name, 0) + 1
    _FAILURES[name] = count
    if count >= FAILURE_THRESHOLD:
        _COOLDOWN_UNTIL[name] = time.time() + COOLDOWN_S


def provider_state() -> dict[str, Any]:
    """Observability snapshot for /health or admin tooling."""
    now = time.time()
    providers: list[dict[str, Any]] = []
    known = set(llm_chain.DEFAULT_ORDER) | {
        p for order in llm_chain.ORDER_FOR.values() for p in order
    }
    for name in sorted(known):
        until = _COOLDOWN_UNTIL.get(name, 0.0)
        open_breaker = bool(until and now < until)
        providers.append(
            {
                "provider": name,
                "available": not open_breaker,
                "failures": _FAILURES.get(name, 0),
                "cooldown_until": until if open_breaker else None,
                "circuit_breaker": "open" if open_breaker else "closed",
            }
        )
    return {"providers": providers, "ts": now}


def order_for(agent: str) -> tuple[str, ...]:
    """Provider cascade for one agent, filtering cooled-down providers."""
    base = llm_chain.order_for(agent)
    filtered = tuple(p for p in base if _provider_available(p))
    # If everything is cooling down, fall back to the original order so we
    # still attempt something rather than returning empty.
    return filtered or base


def complete(
    agent: str,
    system: str,
    user: str,
    *,
    max_tokens: int = llm_chain.DEFAULT_MAX_TOKENS,
    images_b64: Optional[list[str]] = None,
    skip_text_only: bool = False,
    tag: str = "[gateway]",
    order: Optional[tuple[str, ...]] = None,
    mistral: Optional[Any] = None,
    errors: Optional[list] = None,
) -> tuple[Optional[dict], str]:
    """
    Run the provider cascade for `agent`.

    Returns (parsed_json_or_None, provider_name).
    """
    chosen = order or order_for(agent)
    tier_errors: list = errors if errors is not None else []
    parsed, provider = llm_chain.complete_json(
        system,
        user,
        agent=agent,
        tag=tag,
        max_tokens=max_tokens,
        images_b64=images_b64,
        skip_text_only=skip_text_only,
        order=chosen,
        mistral=mistral,
        errors=tier_errors,
    )
    if parsed is not None and provider and provider != "none":
        _record_success(provider)
    elif provider and provider != "none":
        _record_failure(provider)
    elif tier_errors:
        # Blame every provider that actually failed, not just the last one
        # configured for this agent. `llm_chain` tags each exception with the
        # provider that raised it (`navi_provider`, set in every `except`
        # block of its cascade) — without that tag, a broken provider sitting
        # anywhere but last in `chosen` would never trip its own breaker: its
        # failures were being credited to whichever provider happened to be
        # configured last, cooling that one down for errors that were never
        # its own.
        named = {getattr(exc, "navi_provider", None) for exc in tier_errors}
        named.discard(None)
        if named:
            for name in named:
                _record_failure(name)
        else:
            # No tagged exception reached us (should not happen for anything
            # raised inside this codebase) — fall back to the old behaviour
            # rather than record nothing.
            for name in reversed(chosen):
                _record_failure(name)
                break
    return parsed, provider


def any_provider_configured(agent: str = "agent8") -> bool:
    return llm_chain.any_provider_configured(agent)


# Back-compat aliases so call sites can `import llm_gateway as llm_chain` gradually.
complete_json = complete
DEFAULT_ORDER = llm_chain.DEFAULT_ORDER
ORDER_FOR = llm_chain.ORDER_FOR
ADAPTATION_ORDER = llm_chain.ADAPTATION_ORDER
TEXT_ONLY_PROVIDERS = llm_chain.TEXT_ONLY_PROVIDERS
