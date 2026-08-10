"""
One provider cascade, written once.

OpenRouter dual (Gemini 2.5 Flash → Kimi 2.6) leads every agent surface;
Mistral / NVIDIA / Ollama remain paid/local fallbacks. Direct Google Gemini
SDK is no longer in the order (quota 429s); Flash via OpenRouter covers vision.

WHAT MOVES TO THE NEXT TIER. Everything a provider raises moves on. A refusal
(`PlanRefused`) must not be retried down the chain.
"""

from __future__ import annotations

import json
from typing import Any, Callable, Optional

import config

DEFAULT_MAX_TOKENS = 1200

# Text-only tiers that never receive the screenshot.
TEXT_ONLY_PROVIDERS = frozenset({"openrouter_kimi", "nvidia", "ollama"})

# Per-agent provider order (plan §B / architecture audit).
# OpenRouter leads when direct Gemini keys are absent (common in this deploy).
# Ends at mistral — no nvidia/ollama after for agent slots.
ORDER_FOR: dict[str, tuple[str, ...]] = {
    "agent8": ("openrouter", "gemini", "mistral"),
    "agent5": ("openrouter", "gemini", "mistral"),
    "agent6": ("groq", "openrouter", "gemini"),
}

# Fallback when `order_for` has no entry.
DEFAULT_ORDER = (
    "openrouter_flash",
    "openrouter_kimi",
    "mistral",
    "nvidia",
    "ollama",
)

# Page adapter — same as agent6 analysis chain.
ADAPTATION_ORDER = ORDER_FOR["agent6"]


def order_for(agent: str) -> tuple[str, ...]:
    """Provider cascade for one agent slot."""
    return ORDER_FOR.get((agent or "").lower(), DEFAULT_ORDER)


def _extract_json(raw: Any) -> Optional[dict]:
    """First JSON object in a reply, or None. Models wrap it in prose or fences."""
    if isinstance(raw, dict):
        return raw
    text = str(raw or "")
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        parsed = json.loads(text[start : end + 1])
    except (json.JSONDecodeError, ValueError):
        return None
    return parsed if isinstance(parsed, dict) else None


def _mistral_model_for(agent: str) -> str:
    """Per-agent Mistral model. Adapter (agent6) uses large — not Agent 8's small."""
    name = (agent or "").lower()
    if name == "agent8":
        return getattr(config, "AGENT8_MODEL", None) or "mistral-small-latest"
    if name == "agent5":
        return getattr(config, "AGENT5_MODEL", None) or "mistral-large-latest"
    return (
        getattr(config, "AGENT6_MODEL", None)
        or getattr(config, "MISTRAL_MODEL", None)
        or "mistral-large-latest"
    )


def _default_mistral(
    system: str,
    user: str,
    *,
    agent: str,
    max_tokens: int,
    model: Optional[str] = None,
) -> Optional[dict]:
    from mistral_client import make_client

    client = make_client(config.get_agent_key(agent))
    if client is None:
        raise RuntimeError("mistral not configured")
    response = client.chat.complete(
        model=model or _mistral_model_for(agent),
        messages=[
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        temperature=0.2,
        max_tokens=max_tokens,
    )
    raw = response.choices[0].message.content if response.choices else ""
    return _extract_json(raw)


def _try_openrouter_unified(
    *,
    system: str,
    user: str,
    agent: str,
    tag: str,
    max_tokens: int,
    images_b64: Optional[list[str]],
    errors: Optional[list],
) -> Optional[dict]:
    """Single OpenRouter tier — model resolved per agent."""
    try:
        import openrouter_client
    except ImportError:
        print(f"{tag} openrouter skipped (not installed)")
        return None
    if not openrouter_client.openrouter_configured_for(agent):
        print(f"{tag} openrouter skipped (not configured)")
        return None
    model_fn = getattr(config, "openrouter_model_for", None)
    model = (
        model_fn(agent)
        if callable(model_fn)
        else openrouter_client.openrouter_model_flash()
    )
    try:
        return openrouter_client.complete_json(
            system,
            user,
            max_tokens=max_tokens,
            agent=agent,
            model=model,
            images_b64=images_b64,
        )
    except Exception as exc:  # noqa: BLE001
        exc.navi_provider = "openrouter"
        if errors is not None:
            errors.append(exc)
        print(f"[llm_chain] openrouter failed: {type(exc).__name__}: {exc}")
        print(f"{tag} openrouter failed, trying next: {type(exc).__name__}: {exc}")
        return None


def _try_openrouter(
    *,
    which: str,
    system: str,
    user: str,
    agent: str,
    tag: str,
    max_tokens: int,
    images_b64: Optional[list[str]],
    errors: Optional[list],
) -> Optional[dict]:
    try:
        import openrouter_client
    except ImportError:
        print(f"{tag} {which} skipped (not installed)")
        return None
    if not openrouter_client.openrouter_configured_for(agent):
        print(f"{tag} {which} skipped (not configured)")
        return None
    model = (
        openrouter_client.openrouter_model_flash()
        if which == "openrouter_flash"
        else openrouter_client.openrouter_model_kimi()
    )
    try:
        return openrouter_client.complete_json(
            system,
            user,
            max_tokens=max_tokens,
            agent=agent,
            model=model,
            images_b64=images_b64 if which == "openrouter_flash" else None,
        )
    except Exception as exc:  # noqa: BLE001
        exc.navi_provider = which
        if errors is not None:
            errors.append(exc)
        print(f"[llm_chain] {which} failed: {type(exc).__name__}: {exc}")
        print(f"{tag} {which} failed, trying next: {type(exc).__name__}: {exc}")
        return None


def _try_openai_tier(
    module_name: str,
    provider: str,
    system: str,
    user: str,
    *,
    agent: str,
    tag: str,
    max_tokens: int,
    errors: Optional[list] = None,
) -> Optional[dict]:
    """NVIDIA / Ollama text tiers."""
    try:
        client = __import__(module_name)
    except ImportError:
        print(f"{tag} {provider} skipped (not installed)")
        return None

    cooling = getattr(client, f"{provider}_cooling_down", None)
    if callable(cooling) and cooling():
        remaining = getattr(client, f"{provider}_cooldown_remaining", None)
        left = f", {remaining():.0f}s left" if callable(remaining) else ""
        print(f"{tag} {provider} skipped (cooling down after rate limit{left})")
        return None

    configured = getattr(client, f"{provider}_configured_for", None)
    if not callable(configured) or not configured(agent):
        print(f"{tag} {provider} skipped (not configured)")
        return None

    try:
        return client.complete_json(system, user, max_tokens=max_tokens, agent=agent)
    except Exception as exc:  # noqa: BLE001
        exc.navi_provider = provider
        if errors is not None:
            errors.append(exc)
        print(f"[llm_chain] {provider} failed: {type(exc).__name__}: {exc}")
        print(f"{tag} {provider} failed, trying next: {type(exc).__name__}: {exc}")
        return None


def complete_json(
    system: str,
    user: str,
    *,
    agent: str,
    tag: str,
    max_tokens: int = DEFAULT_MAX_TOKENS,
    images_b64: Optional[list[str]] = None,
    mistral: Optional[Callable[[str, str], Optional[dict]]] = None,
    skip_text_only: bool = False,
    order: tuple[str, ...] = DEFAULT_ORDER,
    errors: Optional[list] = None,
) -> tuple[Optional[dict], str]:
    """
    Run the cascade. Returns `(parsed_or_None, provider_name)`.
    """
    for provider in order:
        if skip_text_only and provider in TEXT_ONLY_PROVIDERS:
            continue

        parsed: Optional[dict] = None

        if provider in ("openrouter_flash", "openrouter_kimi", "openrouter"):
            which = (
                "openrouter_kimi"
                if provider == "openrouter"
                else provider
            )
            if provider == "openrouter":
                parsed = _try_openrouter_unified(
                    system=system,
                    user=user,
                    agent=agent,
                    tag=tag,
                    max_tokens=max_tokens,
                    images_b64=images_b64,
                    errors=errors,
                )
            else:
                parsed = _try_openrouter(
                    which=which,
                    system=system,
                    user=user,
                    agent=agent,
                    tag=tag,
                    max_tokens=max_tokens,
                    images_b64=images_b64,
                    errors=errors,
                )

        elif provider == "groq":
            try:
                import groq_client

                if groq_client.groq_cooling_down():
                    print(
                        f"{tag} groq skipped "
                        f"(every key cooling down after rate limit)"
                    )
                    continue
                if not groq_client.groq_configured_for(agent):
                    continue
                parsed = groq_client.complete_json(
                    system,
                    user,
                    max_tokens=max_tokens,
                    agent=agent,
                )
            except ImportError:
                continue
            except Exception as exc:  # noqa: BLE001
                exc.navi_provider = "groq"
                if errors is not None:
                    errors.append(exc)
                print(f"[llm_chain] groq failed: {type(exc).__name__}: {exc}")
                print(f"{tag} groq failed, trying next: {type(exc).__name__}: {exc}")
                continue

        elif provider == "gemini":
            # Full-tier Gemini (not legacy-only).
            try:
                import gemini_client

                if gemini_client.gemini_cooling_down():
                    print(
                        f"{tag} gemini skipped "
                        f"(every key cooling down after rate limit)"
                    )
                    continue
                if not gemini_client.gemini_configured_for(agent):
                    continue
                parsed = gemini_client.complete_json(
                    system,
                    user,
                    images_b64=images_b64 or None,
                    max_tokens=max_tokens,
                    agent=agent,
                )
            except ImportError:
                continue
            except Exception as exc:  # noqa: BLE001
                exc.navi_provider = "gemini"
                if errors is not None:
                    errors.append(exc)
                print(f"[llm_chain] gemini failed: {type(exc).__name__}: {exc}")
                print(f"{tag} gemini failed, trying next: {type(exc).__name__}: {exc}")
                continue

        elif provider == "mistral":
            try:
                if mistral is not None:
                    parsed = mistral(system, user)
                else:
                    parsed = _default_mistral(
                        system, user, agent=agent, max_tokens=max_tokens
                    )
            except Exception as exc:  # noqa: BLE001
                exc.navi_provider = "mistral"
                if errors is not None:
                    errors.append(exc)
                print(f"[llm_chain] mistral failed: {type(exc).__name__}: {exc}")
                print(f"{tag} mistral failed, trying next: {type(exc).__name__}: {exc}")
                continue

        elif provider in ("nvidia", "ollama"):
            parsed = _try_openai_tier(
                f"{provider}_client",
                provider,
                system,
                user,
                agent=agent,
                tag=tag,
                max_tokens=max_tokens,
                errors=errors,
            )
        else:
            print(f"{tag} unknown provider skipped: {provider}")
            continue

        if parsed is not None:
            print(f"{tag} provider", {"provider": provider})
            return parsed, provider

    return None, "none"


def any_provider_configured(agent: str) -> bool:
    """True when at least one tier could answer."""
    try:
        import openrouter_client

        if openrouter_client.openrouter_configured_for(agent):
            return True
    except ImportError:
        pass
    try:
        import ollama_client

        if ollama_client.ollama_configured_for(agent):
            return True
    except ImportError:
        pass
    try:
        import nvidia_client

        if nvidia_client.nvidia_configured_for(agent):
            return True
    except ImportError:
        pass
    return bool(config.MISTRAL_API_KEY or config.get_agent_key(agent))
