import asyncio
import logging
import os
import warnings
from dataclasses import dataclass

import streamlit as st
from browser_use import Agent, Browser, BrowserConfig
from firecrawl import Firecrawl
from langchain_google_genai import ChatGoogleGenerativeAI

warnings.filterwarnings("ignore")

# --- Logging Configuration -----------------------------------------------
logging.basicConfig(level=logging.INFO, format="%(message)s")
log = logging.getLogger("agent")

# --- API keys (hardcoded) ------------------------------------------------
# Read from the environment. These were literals in this file, which meant the
# working keys travelled with every copy of the source. Both have been exposed
# and MUST be rotated — deleting them here does not un-share them.
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY")
FIRECRAWL_API_KEY = os.environ.get("FIRECRAWL_API_KEY")


# --- Config -------------------------------------------------------------
@dataclass(frozen=True)
class Config:
    gemini_model: str = "gemini-1.5-flash"  # Valid Gemini model
    max_agent_steps: int = 6
    default_search_limit: int = 5
    headless: bool = os.getenv("BROWSER_HEADLESS", "false").lower() == "true"  # Environment-controlled
    start_url: str = "https://www.google.com"
    user_data_dir: str = os.path.join(os.getcwd(), "browser_profile")


CFG = Config()


def load_api_keys() -> tuple[str, str]:
    missing = [
        name for name, val in [("GEMINI_API_KEY", GEMINI_API_KEY), ("FIRECRAWL_API_KEY", FIRECRAWL_API_KEY)]
        if not val or "VOTRE_CLE_API" in val
    ]
    if missing:
        raise SystemExit(f"Missing or placeholder value(s) for: {', '.join(missing)}.")
    return GEMINI_API_KEY, FIRECRAWL_API_KEY


def parse_search_command(prompt: str) -> tuple[str, int] | None:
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


# --- Agents ---------------------------------------------------------------
class SearchAgent:
    def __init__(self, api_key: str):
        self._client = Firecrawl(api_key=api_key)

    async def search(self, query: str, limit: int) -> str:
        if not query:
            return "⚠️ Merci de préciser une requête après 'search:' ou 'recherche:'."

        try:
            results = await asyncio.to_thread(self._client.search, query, limit=limit)
        except Exception as e:
            return f"❌ Erreur Firecrawl : {e}"

        if not results.web:
            return "Aucun résultat trouvé."

        formatted_out = [f"🔎 **Résultats Firecrawl pour '{query}' :**\n"]
        for i, r in enumerate(results.web, start=1):
            formatted_out.append(f"**[{i}] [{r.title}]({r.url})**\n")
        return "\n".join(formatted_out)


class BrowserAgent:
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
            use_vision=True,  # Gemini prend en charge la vision par défaut
        )
        try:
            history = await agent.run(max_steps=CFG.max_agent_steps)
            return history.final_result()
        except Exception as e:
            log.error(f"❌ Erreur pendant l'exécution : {e}")
            return f"❌ Erreur : {e}"

    async def status_line(self) -> tuple[str, str]:
        try:
            page = await self._context.get_current_page()
            if not page:
                return "N/A", "N/A"
            return page.url, await page.title()
        except Exception:
            return "Page non chargée", "N/A"


# --- Gestionnaires Global / Singleton pour Streamlit ------------------------

@st.cache_resource
def get_event_loop():
    """Crée une seule boucle d'événements unique pour l'application."""
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    return loop


@st.cache_resource
def get_browser_and_context():
    """Conserve une seule instance du navigateur Chrome ouverte."""
    loop = get_event_loop()
    
    gemini_key, firecrawl_key = load_api_keys()

    # Instanciation native du LLM Gemini via LangChain
    llm = ChatGoogleGenerativeAI(
        model=CFG.gemini_model,
        google_api_key=gemini_key,
        temperature=0.2,
    )
    
    search_agent = SearchAgent(firecrawl_key)

    browser = Browser(
        config=BrowserConfig(
            headless=CFG.headless,
            user_data_dir=CFG.user_data_dir,
            chrome_instance_path=None,
        )
    )

    async def _setup():
        context = await browser.new_context()
        page = await context.get_current_page()
        try:
            await page.goto(CFG.start_url, wait_until="commit", timeout=30_000)
        except Exception as e:
            log.warning(f"⚠️ Erreur mineure au chargement initial : {e}")
        return context

    context = loop.run_until_complete(_setup())
    browser_agent = BrowserAgent(llm, context)

    return search_agent, browser_agent


def run_async(coro):
    """Exécute les coroutines dans la boucle asynchrone partagée."""
    loop = get_event_loop()
    return loop.run_until_complete(coro)


# --- UI Streamlit ---------------------------------------------------------
st.set_page_config(page_title="Navi AI Agent", page_icon="🤖", layout="wide")

# Initialisation des composants uniques
search_agent, browser_agent = get_browser_and_context()

if "messages" not in st.session_state:
    st.session_state.messages = []

# Barre latérale : Métriques & Informations
with st.sidebar:
    st.title("📌 Statut du Navigateur")
    url, title = run_async(browser_agent.status_line())
    
    st.markdown(f"**URL Actuelle :**\n`{url}`")
    st.markdown(f"**Titre de la page :**\n`{title}`")
    st.divider()
    st.info(
        "💡 **Commandes d'aide :**\n"
        "- `search: <requête>` ou `recherche: <requête>` pour Firecrawl (ex: `search: python | 3`).\n"
        "- Toute autre phrase pilote le navigateur Chrome."
    )

st.title("🤖 Navi — Agent Interactif Web & Recherche (Gemini)")

# Historique du chat
for message in st.session_state.messages:
    with st.chat_message(message["role"]):
        st.markdown(message["content"])

# Entrée Utilisateur
if prompt := st.chat_input("Que voulez-vous faire ?"):
    st.session_state.messages.append({"role": "user", "content": prompt})
    with st.chat_message("user"):
        st.markdown(prompt)

    with st.chat_message("assistant"):
        try:
            search_command = parse_search_command(prompt)
            
            if search_command:
                query, limit = search_command
                with st.spinner(f"🔎 Recherche Firecrawl pour '{query}'..."):
                    response = run_async(search_agent.search(query, limit))
            else:
                with st.spinner("⏳ Action en cours sur le navigateur..."):
                    result = run_async(browser_agent.execute(prompt))
                    response = f"✅ **Résultat :**\n{result}" if result else "❌ Action terminée sans résultat."
        except Exception as e:
            log.error(f"❌ Erreur lors de l'exécution : {e}", exc_info=True)
            response = (
                f"❌ Une erreur s'est produite. Veuillez réessayer.\n\n"
                f"**Détails :** {str(e)[:200]}"
            )

        st.markdown(response)
        st.session_state.messages.append({"role": "assistant", "content": response})
        st.rerun()