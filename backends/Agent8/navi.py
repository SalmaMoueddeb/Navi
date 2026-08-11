import asyncio
import importlib.metadata
import logging
import os
import warnings
from dataclasses import dataclass

warnings.filterwarnings("ignore")  # silence LangChain deprecation noise

import json
import re
from typing import Any, List, Optional

import requests
from browser_use import Agent, Browser, BrowserConfig
from firecrawl import Firecrawl
from json_repair import repair_json
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.outputs import ChatGeneration, ChatResult

logging.basicConfig(level=logging.INFO, format="%(message)s")
log = logging.getLogger("agent")


# --- API keys (hardcoded) ------------------------------------------------
# Read from the environment. These were literals in this file, which meant the
# working keys travelled with every copy of the source. Both have been exposed
# and MUST be rotated — deleting them here does not un-share them.
NVIDIA_API_KEY = os.environ.get("NVIDIA_API_KEY")
FIRECRAWL_API_KEY = os.environ.get("FIRECRAWL_API_KEY")


# --- Config -------------------------------------------------------------
@dataclass(frozen=True)
class Config:
    nvidia_model: str = "google/diffusiongemma-26b-a4b-it"
    max_agent_steps: int = 6
    default_search_limit: int = 5
    headless: bool = os.getenv("BROWSER_HEADLESS", "false").lower() == "true"  # Environment-controlled
    start_url: str = "https://www.google.com"
    user_data_dir: str = os.path.join(os.getcwd(), "browser_profile")


CFG = Config()


def load_api_keys() -> tuple[str, str]:
    """Return the hardcoded keys, failing fast with a clear message if either is left empty."""
    missing = [
        name for name, val in [("NVIDIA_API_KEY", NVIDIA_API_KEY), ("FIRECRAWL_API_KEY", FIRECRAWL_API_KEY)]
        if not val
    ]
    if missing:
        raise SystemExit(f"Missing value(s) for: {', '.join(missing)}. Fill them in at the top of the script.")
    return NVIDIA_API_KEY, FIRECRAWL_API_KEY


class NvidiaChatModel(BaseChatModel):
    """
    Minimal LangChain-compatible wrapper around the NVIDIA integrate.api.nvidia.com
    chat completions endpoint, using plain `requests` exactly as provided —
    no token counting, no usage tracking, just a straight passthrough call.
    """

    api_key: str
    model_name: str = "google/diffusiongemma-26b-a4b-it"
    temperature: float = 0.2  # lower than 1.0: structured JSON output is much more reliable at low temp
    top_p: float = 0.95
    max_tokens: int = 4096
    invoke_url: str = "https://integrate.api.nvidia.com/v1/chat/completions"

    @property
    def _llm_type(self) -> str:
        return "nvidia-chat"

    @staticmethod
    def _to_nvidia_messages(messages: List[BaseMessage]) -> List[dict]:
        role_map = {"human": "user", "ai": "assistant", "system": "system"}
        return [{"role": role_map.get(m.type, "user"), "content": m.content} for m in messages]

    @staticmethod
    def _clean_and_repair_json(raw: str) -> str:
        """
        browser-use expects the assistant content to be a single valid JSON object
        for its actual agent steps, but it ALSO sends plain-text prompts (e.g. a
        startup sanity check: "What is the capital of France?"). Only content that
        actually looks like JSON should go through repair — running json_repair on
        plain text can silently mangle it into an empty/garbage string.
        """
        text = raw.strip()
        if not text:
            return text

        # Strip markdown code fences if present (```json ... ``` or ``` ... ```)
        fence_match = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.DOTALL)
        if fence_match:
            text = fence_match.group(1)

        # Not JSON-shaped (e.g. plain-text sanity check answer) -> leave untouched.
        if not text.lstrip().startswith("{"):
            return text

        try:
            json.loads(text)
            return text
        except (json.JSONDecodeError, ValueError):
            repaired = repair_json(text)
            if not repaired or not repaired.strip():
                log.warning(f"⚠️ json_repair produced empty output, keeping original.\nRaw: {text!r}")
                return text
            if repaired != text:
                log.warning(f"⚠️ Repaired malformed JSON.\nRaw:      {text!r}\nRepaired: {repaired!r}")
            return repaired

    def _generate(
        self,
        messages: List[BaseMessage],
        stop: Optional[List[str]] = None,
        run_manager: Optional[Any] = None,
        **kwargs: Any,
    ) -> ChatResult:
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Accept": "application/json",
        }
        payload = {
            "messages": self._to_nvidia_messages(messages),
            "model": self.model_name,
            "chat_template_kwargs": {"enable_thinking": True},
            "max_tokens": self.max_tokens,
            "stream": False,
            "temperature": self.temperature,
            "top_p": self.top_p,
        }

        response = requests.post(self.invoke_url, headers=headers, json=payload)
        response.raise_for_status()
        data = response.json()
        content = data["choices"][0]["message"]["content"]
        content = self._clean_and_repair_json(content)

        message = AIMessage(content=content)
        return ChatResult(generations=[ChatGeneration(message=message)])


def parse_search_command(prompt: str) -> tuple[str, int] | None:
    """
    Return (query, limit) if the prompt is a search command, else None.
    Accepts: 'search: <query>' / 'recherche: <query>', optionally with '| N' to set a result limit.
    """
    lowered = prompt.strip().lower()
    for prefix in ("search:", "recherche:"):
        if lowered.startswith(prefix):
            rest = prompt.strip()[len(prefix):].strip()
            if "|" in rest:
                query, _, limit_str = rest.rpartition("|")
                query = query.strip()
                try:
                    limit = max(1, int(limit_str.strip()))
                except ValueError:
                    limit = CFG.default_search_limit
            else:
                query, limit = rest, CFG.default_search_limit
            return query, limit
    return None


class SearchAgent:
    """Thin async wrapper around the (blocking) Firecrawl SDK."""

    def __init__(self, api_key: str):
        self._client = Firecrawl(api_key=api_key)

    async def search(self, query: str, limit: int) -> None:
        if not query:
            log.warning("⚠️  Merci de préciser une requête après 'search:' ou 'recherche:'.")
            return

        log.info(f"\n🔎 Recherche Firecrawl : '{query}' (limit={limit})")
        try:
            # firecrawl-py is sync; run it off the event loop so it never
            # blocks anything else (input handling, browser events, etc.)
            results = await asyncio.to_thread(self._client.search, query, limit=limit)
        except Exception as e:
            log.error(f"❌ Erreur Firecrawl : {e}")
            return

        if not results.web:
            log.info("Aucun résultat trouvé.")
            return

        for i, r in enumerate(results.web, start=1):
            log.info(f"\n[{i}] {r.title}\n    {r.url}")


class BrowserAgent:
    """Wraps browser-use for one-shot interactive instructions."""

    def __init__(self, llm, browser_context):
        self._llm = llm
        self._context = browser_context

    async def execute(self, user_prompt: str) -> str | None:
        instruction = (
            f"Perform ONLY the immediate action for this user command: '{user_prompt}'. "
            f"Do not close the page or open unnecessary tabs."
        )
        agent = Agent(
            task=instruction,
            llm=self._llm,
            browser_context=self._context,
            use_vision=False,
        )
        try:
            history = await agent.run(max_steps=CFG.max_agent_steps)
            return history.final_result()
        except Exception as e:
            log.error(f"❌ Erreur pendant l'exécution de l'action : {e}")
            return None

    async def status_line(self) -> str:
        page = await self._context.get_current_page()
        if not page:
            return "📍 URL Actuelle : N/A\n📄 Titre        : N/A"
        url = page.url
        title = await page.title()
        return f"📍 URL Actuelle : {url}\n📄 Titre        : {title}"


async def get_input(prompt: str) -> str:
    """Non-blocking input() so we never freeze the event loop."""
    return await asyncio.to_thread(input, prompt)


async def main():
    nvidia_key, firecrawl_key = load_api_keys()

    log.info(f"browser-use: {importlib.metadata.version('browser-use')}")
    log.info("Installation OK ✅")

    llm = NvidiaChatModel(api_key=nvidia_key, model_name=CFG.nvidia_model)
    log.info(f"LLM NVIDIA ({CFG.nvidia_model}) ready ✅")

    search_agent = SearchAgent(firecrawl_key)
    log.info("Firecrawl ready ✅")

    browser = Browser(
        config=BrowserConfig(
            headless=CFG.headless,
            user_data_dir=CFG.user_data_dir,
            chrome_instance_path=None,
        )
    )
    log.info("Browser ready ✅")

    browser_context = None
    try:
        browser_context = await browser.new_context()
        page = await browser_context.get_current_page()
        await page.goto(CFG.start_url, wait_until="domcontentloaded", timeout=60_000)

        browser_agent = BrowserAgent(llm, browser_context)

        log.info("\n==========================================")
        log.info("🤖 Agent Interactif Démarré !")
        log.info("   'search: <requête>' ou 'recherche: <requête>' → Firecrawl")
        log.info("   (ajoutez ' | N' pour N résultats, ex: 'search: gpu | 10')")
        log.info("   Toute autre commande pilote le navigateur via Gemini.")
        log.info("   'exit' / 'quit' pour fermer.")
        log.info("==========================================\n")

        while True:
            log.info("\n" + "=" * 50)
            log.info(await browser_agent.status_line())
            log.info("=" * 50)

            prompt = await get_input("\n🤖 Que voulez-vous faire ? : ")

            if prompt.strip().lower() in {"exit", "quit"}:
                log.info("Fermeture du navigateur... Au revoir !")
                break

            if not prompt.strip():
                continue

            search = parse_search_command(prompt)
            if search:
                query, limit = search
                await search_agent.search(query, limit)
                continue

            log.info("\n⏳ Exécution de l'action via le navigateur...")
            result = await browser_agent.execute(prompt)
            if result:
                log.info(f"✅ Résultat : {result}")

    except KeyboardInterrupt:
        log.info("\nInterruption clavier détectée, fermeture...")
    finally:
        if browser_context:
            await browser_context.close()
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
