import asyncio
import base64
import logging
import os
import warnings
from dataclasses import dataclass

import streamlit as st
from browser_use import Agent, Browser, BrowserConfig
from firecrawl import Firecrawl
from langchain_google_genai import ChatGoogleGenerativeAI
from mistralai.client import Mistral

warnings.filterwarnings("ignore")

# --- Logging Configuration -----------------------------------------------
logging.basicConfig(level=logging.INFO, format="%(message)s")
log = logging.getLogger("agent")

# --- API Keys -----------------------------------------------------------
# Read from the environment. These were literals in this file, which meant the
# working keys travelled with every copy of the source. All three have been
# exposed and MUST be rotated — deleting them here does not un-share them.
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY")
FIRECRAWL_API_KEY = os.environ.get("FIRECRAWL_API_KEY")
MISTRAL_API_KEY = os.environ.get("MISTRAL_API_KEY")


# --- Config -------------------------------------------------------------
@dataclass(frozen=True)
class Config:
    gemini_model: str = "gemini-3.5-flash-lite"
    tts_model: str = "voxtral-mini-tts-2603"
    stt_model: str = "voxtral-mini-latest"
    max_agent_steps: int = 6
    default_search_limit: int = 5
    headless: bool = False
    start_url: str = "https://www.google.com"
    user_data_dir: str = os.path.join(os.getcwd(), "browser_profile")


CFG = Config()


def load_api_keys() -> tuple[str, str, str]:
    missing = [
        name
        for name, val in [
            ("GEMINI_API_KEY", GEMINI_API_KEY),
            ("FIRECRAWL_API_KEY", FIRECRAWL_API_KEY),
            ("MISTRAL_API_KEY", MISTRAL_API_KEY),
        ]
        if not val or "VOTRE_CLE_API" in val
    ]
    if missing:
        raise SystemExit(f"Missing value(s) for: {', '.join(missing)}.")
    return GEMINI_API_KEY, FIRECRAWL_API_KEY, MISTRAL_API_KEY


# --- Voice Helpers (STT & TTS via Mistral) -------------------------------
class VoiceManager:
    def __init__(self, api_key: str):
        self.client = Mistral(api_key=api_key)

    def transcribe_audio(self, audio_bytes: bytes, filename: str = "input_voice.wav") -> str:
        """Converts user recorded audio to text using Mistral STT (Voxtral)."""
        try:
            transcription = self.client.audio.transcriptions.complete(
                model=CFG.stt_model,
                file={
                    "content": audio_bytes,
                    "file_name": filename,
                },
            )
            return transcription.text.strip()
        except Exception as e:
            log.error(f"❌ STT Error: {e}")
            return ""

    def generate_speech(self, text: str, voice_id: str = "en_paul_sad") -> bytes | None:
        """Converts agent response text to audio bytes using Mistral TTS (Voxtral)."""
        if not text:
            return None
        try:
            audio = self.client.audio.speech.complete(
                model=CFG.tts_model,
                input=text,
                response_format="mp3",
                stream=False,
                voice_id=voice_id,
            )
            return base64.b64decode(audio.audio_data)
        except Exception as e:
            log.error(f"❌ TTS Error: {e}")
            return None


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
            use_vision=True,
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


# --- Streamlit Singletons ------------------------------------------------

@st.cache_resource
def get_event_loop():
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    return loop


@st.cache_resource
def get_services():
    """Initializes LLM, Firecrawl, Voice, and Browser once."""
    loop = get_event_loop()
    gemini_key, firecrawl_key, mistral_key = load_api_keys()

    llm = ChatGoogleGenerativeAI(
        model=CFG.gemini_model,
        google_api_key=gemini_key,
        temperature=0.2,
    )

    search_agent = SearchAgent(firecrawl_key)
    voice_manager = VoiceManager(mistral_key)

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

    return search_agent, browser_agent, voice_manager


def run_async(coro):
    loop = get_event_loop()
    return loop.run_until_complete(coro)


# --- UI Streamlit ---------------------------------------------------------
st.set_page_config(page_title="Navi AI Agent", page_icon="🤖", layout="wide")

search_agent, browser_agent, voice_manager = get_services()

if "messages" not in st.session_state:
    st.session_state.messages = []

# Sidebar Controls & Audio Input
with st.sidebar:
    st.title("📌 Statut du Navigateur")
    url, title = run_async(browser_agent.status_line())

    st.markdown(f"**URL Actuelle :**\n`{url}`")
    st.markdown(f"**Titre de la page :**\n`{title}`")
    st.divider()

    st.subheader("🎙️ Entrée Vocale (STT)")
    audio_file = st.audio_input("Enregistrer un message vocal")
    st.caption("Mistral Voxtral retranscrira et soumettra automatiquement.")

    st.divider()
    enable_tts = st.toggle("🔊 Activer la réponse vocale (TTS)", value=True)

    st.info(
        "💡 **Commandes :**\n"
        "- Tapez ou parlez à l'agent.\n"
        "- `search: <requête>` pour utiliser Firecrawl."
    )

st.title("🤖 Navi — Agent Vocal & Web (Gemini + Mistral Voxtral)")

# Handle Voice Input conversion
prompt = None
if audio_file is not None:
    # Read bytes once
    audio_bytes = audio_file.getvalue()
    # Unique session check to prevent infinite re-triggering loop
    if st.session_state.get("last_audio") != audio_bytes:
        st.session_state.last_audio = audio_bytes
        with st.spinner("🎙️ Transcription vocale par Mistral Voxtral..."):
            prompt = voice_manager.transcribe_audio(audio_bytes, audio_file.name)
            if prompt:
                st.toast(f"Transcrit : {prompt}", icon="🎙️")

# If no audio trigger, get normal text input
if not prompt:
    prompt = st.chat_input("Que voulez-vous faire ?")

# Render chat history
for message in st.session_state.messages:
    with st.chat_message(message["role"]):
        st.markdown(message["content"])
        if "audio" in message and message["audio"]:
            st.audio(message["audio"], format="audio/mp3")

# Handle active turn
if prompt:
    st.session_state.messages.append({"role": "user", "content": prompt})
    with st.chat_message("user"):
        st.markdown(prompt)

    with st.chat_message("assistant"):
        search_command = parse_search_command(prompt)

        if search_command:
            query, limit = search_command
            with st.spinner(f"🔎 Recherche Firecrawl pour '{query}'..."):
                response_text = run_async(search_agent.search(query, limit))
        else:
            with st.spinner("⏳ Action en cours sur le navigateur..."):
                result = run_async(browser_agent.execute(prompt))
                response_text = f"✅ **Résultat :**\n{result}" if result else "❌ Action terminée sans résultat."

        st.markdown(response_text)

        # Generate Audio Response (TTS) via Mistral if toggled
        audio_response_bytes = None
        if enable_tts:
            with st.spinner("🔊 Génération du message vocal..."):
                # Clean markdown tags before sending to TTS engine for natural reading
                clean_text = response_text.replace("*", "").replace("`", "").replace("#", "")
                audio_response_bytes = voice_manager.generate_speech(clean_text)
                if audio_response_bytes:
                    st.audio(audio_response_bytes, format="audio/mp3")

        # Save to chat history
        st.session_state.messages.append(
            {
                "role": "assistant",
                "content": response_text,
                "audio": audio_response_bytes,
            }
        )
        st.rerun()