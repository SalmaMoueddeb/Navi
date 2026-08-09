import asyncio
import importlib.metadata
import logging
import os
import warnings
from dataclasses import dataclass

warnings.filterwarnings("ignore")  # silence LangChain deprecation noise

from browser_use import Agent, Browser, BrowserConfig
from langchain_google_genai import ChatGoogleGenerativeAI
from firecrawl import Firecrawl

logging.basicConfig(level=logging.INFO, format="%(message)s")
log = logging.getLogger("agent")


# --- API keys (hardcoded) ------------------------------------------------
GOOGLE_API_KEY = "type ur api key "
FIRECRAWL_API_KEY = "type ur api key"


# --- Config -------------------------------------------------------------
@dataclass(frozen=True)
class Config:
    gemini_model: str = "gemini-2.5-flash"
    max_agent_steps: int = 2
    default_search_limit: int = 5
    headless: bool = False
    start_url: str = "https://www.google.com"
    user_data_dir: str = os.path.join(os.getcwd(), "browser_profile")


CFG = Config()


def load_api_keys() -> tuple[str, str]:
    """Return the hardcoded keys, failing fast with a clear message if either is left empty."""
    missing = [
        name for name, val in [("GOOGLE_API_KEY", GOOGLE_API_KEY), ("FIRECRAWL_API_KEY", FIRECRAWL_API_KEY)]
        if not val
    ]
    if missing:
        raise SystemExit(f"Missing value(s) for: {', '.join(missing)}. Fill them in at the top of the script.")
    return GOOGLE_API_KEY, FIRECRAWL_API_KEY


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
    google_key, firecrawl_key = load_api_keys()
    os.environ["GOOGLE_API_KEY"] = google_key
    os.environ["FIRECRAWL_API_KEY"] = firecrawl_key

    log.info(f"browser-use: {importlib.metadata.version('browser-use')}")
    log.info("Installation OK ✅")

    llm = ChatGoogleGenerativeAI(model=CFG.gemini_model, temperature=0)
    log.info("LLM Gemini ready ✅")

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
