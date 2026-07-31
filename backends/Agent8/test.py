import asyncio
import importlib.metadata
import logging
import os
import warnings
from dataclasses import dataclass

warnings.filterwarnings("ignore")  # silence LangChain deprecation noise

import json
import re
import threading
import time
from typing import Any, List, Optional

import pyttsx3
import requests
import speech_recognition as sr
from browser_use import Agent, Browser, BrowserConfig
from firecrawl import Firecrawl
from json_repair import repair_json
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.outputs import ChatGeneration, ChatResult

logging.basicConfig(level=logging.INFO, format="%(message)s")
log = logging.getLogger("agent")


# --- API keys (hardcoded) ------------------------------------------------
NVIDIA_API_KEY = ""
FIRECRAWL_API_KEY = ""


# --- Config -------------------------------------------------------------
@dataclass(frozen=True)
class Config:
    nvidia_model: str = "google/diffusiongemma-26b-a4b-it"
    max_agent_steps: int = 6
    default_search_limit: int = 5
    headless: bool = False
    start_url: str = "https://www.google.com"
    user_data_dir: str = os.path.join(os.getcwd(), "browser_profile")
    voice_language: str = "fr-FR"   # speech recognition language
    tts_rate: int = 175             # words per minute for text-to-speech
    listen_timeout: int = 8         # seconds to wait for speech to start
    phrase_time_limit: int = 15     # max seconds for a single spoken command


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


# --- Shared NVIDIA API helper (throttle + retry/backoff on 429) ---------
_nvidia_call_lock = threading.Lock()
_nvidia_last_call_time = 0.0
NVIDIA_MIN_CALL_INTERVAL = 1.5   # seconds between calls, client-side throttle
NVIDIA_MAX_RETRIES = 5
NVIDIA_RETRY_BASE_DELAY = 3.0    # seconds, doubles each retry (exponential backoff)


def _nvidia_throttle() -> None:
    """Enforce a minimum delay between consecutive NVIDIA API calls to avoid bursts that trigger 429s."""
    global _nvidia_last_call_time
    with _nvidia_call_lock:
        wait = NVIDIA_MIN_CALL_INTERVAL - (time.monotonic() - _nvidia_last_call_time)
        if wait > 0:
            time.sleep(wait)
        _nvidia_last_call_time = time.monotonic()


def nvidia_chat_completion(payload: dict, api_key: str) -> dict:
    """
    POST to the NVIDIA chat completions endpoint with client-side throttling and
    automatic retry/backoff on 429 (Too Many Requests), so a transient rate limit
    doesn't fail the whole browser-use step.
    """
    headers = {"Authorization": f"Bearer {api_key}", "Accept": "application/json"}
    url = "https://integrate.api.nvidia.com/v1/chat/completions"

    for attempt in range(1, NVIDIA_MAX_RETRIES + 1):
        _nvidia_throttle()
        response = requests.post(url, headers=headers, json=payload)

        if response.status_code == 429:
            retry_after = response.headers.get("Retry-After")
            try:
                wait = float(retry_after) if retry_after else NVIDIA_RETRY_BASE_DELAY * (2 ** (attempt - 1))
            except ValueError:
                wait = NVIDIA_RETRY_BASE_DELAY * (2 ** (attempt - 1))
            log.warning(f"⏳ Rate limit NVIDIA (429) — tentative {attempt}/{NVIDIA_MAX_RETRIES}, attente {wait:.1f}s...")
            time.sleep(wait)
            continue

        response.raise_for_status()
        return response.json()

    raise RuntimeError("NVIDIA API : rate limit persistant après plusieurs tentatives.")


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
    def _patch_known_action_schemas(parsed: Any) -> Any:
        """
        The model sometimes emits syntactically valid JSON that's still missing a
        field browser-use's pydantic schema requires (e.g. extract_content without
        should_strip_link_urls). json_repair can't fix this — it's not a syntax
        error. Patch the known gaps here instead of letting a valid-but-incomplete
        action crash the step.
        """
        if not isinstance(parsed, dict):
            return parsed
        actions = parsed.get("action")
        if isinstance(actions, list):
            for action in actions:
                if isinstance(action, dict) and isinstance(action.get("extract_content"), dict):
                    action["extract_content"].setdefault("should_strip_link_urls", False)
        return parsed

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
            parsed = json.loads(text)
        except (json.JSONDecodeError, ValueError):
            repaired = repair_json(text)
            if not repaired or not repaired.strip():
                log.warning(f"⚠️ json_repair produced empty output, keeping original.\nRaw: {text!r}")
                return text
            if repaired != text:
                log.warning(f"⚠️ Repaired malformed JSON.\nRaw:      {text!r}\nRepaired: {repaired!r}")
            try:
                parsed = json.loads(repaired)
            except (json.JSONDecodeError, ValueError, TypeError):
                return repaired  # give up further patching, hand back the repaired text as-is

        parsed = NvidiaChatModel._patch_known_action_schemas(parsed)
        return json.dumps(parsed)

    def _generate(
        self,
        messages: List[BaseMessage],
        stop: Optional[List[str]] = None,
        run_manager: Optional[Any] = None,
        **kwargs: Any,
    ) -> ChatResult:
        payload = {
            "messages": self._to_nvidia_messages(messages),
            "model": self.model_name,
            "chat_template_kwargs": {"enable_thinking": True},
            "max_tokens": self.max_tokens,
            "stream": False,
            "temperature": self.temperature,
            "top_p": self.top_p,
        }

        data = nvidia_chat_completion(payload, self.api_key)
        content = data["choices"][0]["message"]["content"]
        content = self._clean_and_repair_json(content)

        message = AIMessage(content=content)
        return ChatResult(generations=[ChatGeneration(message=message)])


# --- Voice I/O ------------------------------------------------------------
class VoiceInterface:
    """
    Speech-to-text (microphone, via Google's free recognition API through
    SpeechRecognition) and text-to-speech (fully offline, via pyttsx3 / SAPI5
    on Windows). Both are blocking under the hood, so they're run in a
    thread via asyncio.to_thread to avoid freezing the event loop.
    """

    def __init__(self, language: str = CFG.voice_language, tts_rate: int = CFG.tts_rate):
        self._recognizer = sr.Recognizer()
        self._mic = sr.Microphone()
        self._language = language

        self._tts = pyttsx3.init()
        self._tts.setProperty("rate", tts_rate)

        # Quick one-time mic calibration for ambient noise.
        with self._mic as source:
            self._recognizer.adjust_for_ambient_noise(source, duration=0.5)

    def _listen_sync(self) -> Optional[str]:
        try:
            with self._mic as source:
                log.info("🎙️  Je vous écoute...")
                audio = self._recognizer.listen(
                    source,
                    timeout=CFG.listen_timeout,
                    phrase_time_limit=CFG.phrase_time_limit,
                )
        except sr.WaitTimeoutError:
            log.warning("⏱️  Aucun son détecté, réessayez.")
            return None

        try:
            text = self._recognizer.recognize_google(audio, language=self._language)
            log.info(f"🗣️  Vous avez dit : {text}")
            return text
        except sr.UnknownValueError:
            log.warning("⚠️  Je n'ai pas compris, pouvez-vous répéter ?")
            return None
        except sr.RequestError as e:
            log.error(f"❌ Erreur du service de reconnaissance vocale : {e}")
            return None

    async def listen(self) -> Optional[str]:
        return await asyncio.to_thread(self._listen_sync)

    def _speak_sync(self, text: str) -> None:
        self._tts.say(text)
        self._tts.runAndWait()

    async def speak(self, text: str) -> None:
        if not text or not text.strip():
            return
        await asyncio.to_thread(self._speak_sync, text)


def summarize_page_content(text: str, api_key: str, model: str, max_chars: int = 6000) -> Optional[str]:
    """
    Ask the NVIDIA LLM to summarize the FULL page text (document.body.innerText,
    which includes content above and below the current scroll position — not
    just what's currently visible in the viewport). Plain-text prompt/response,
    completely separate from the JSON-driven browser-use agent calls.
    """
    text = (text or "").strip()
    if not text:
        return None

    trimmed = text[:max_chars]
    headers = {"Authorization": f"Bearer {api_key}", "Accept": "application/json"}
    payload = {
        "messages": [
            {
                "role": "system",
                "content": (
                    "Tu résumes le contenu d'une page web en français, de façon claire et concise, "
                    "pour aider un utilisateur à comprendre ce que contient TOUTE la page (y compris "
                    "ce qui n'est pas visible à l'écran actuellement) et ce qu'il peut y faire ensuite. "
                    "Réponds uniquement en texte normal, jamais en JSON."
                ),
            },
            {
                "role": "user",
                "content": f"Voici le texte complet de la page :\n\n{trimmed}\n\n"
                           f"Résume en 3 à 5 phrases ce que contient cette page et les actions possibles.",
            },
        ],
        "model": model,
        "max_tokens": 500,
        "stream": False,
        "temperature": 0.3,
        "top_p": 0.9,
    }

    try:
        response = requests.post(
            "https://integrate.api.nvidia.com/v1/chat/completions", headers=headers, json=payload
        )
        response.raise_for_status()
        data = response.json()
        return data["choices"][0]["message"]["content"].strip()
    except Exception as e:
        log.error(f"❌ Erreur lors du résumé de la page : {e}")
        return None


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

    async def search(self, query: str, limit: int) -> str:
        """Runs the search, logs full results, and returns a short spoken-friendly summary."""
        if not query:
            msg = "Merci de préciser une requête après 'search:' ou 'recherche:'."
            log.warning(f"⚠️  {msg}")
            return msg

        log.info(f"\n🔎 Recherche Firecrawl : '{query}' (limit={limit})")
        try:
            results = await asyncio.to_thread(self._client.search, query, limit=limit)
        except Exception as e:
            msg = f"Erreur Firecrawl : {e}"
            log.error(f"❌ {msg}")
            return msg

        if not results.web:
            log.info("Aucun résultat trouvé.")
            return "Aucun résultat trouvé."

        for i, r in enumerate(results.web, start=1):
            log.info(f"\n[{i}] {r.title}\n    {r.url}")

        top = results.web[0]
        return f"J'ai trouvé {len(results.web)} résultats. Le premier est : {top.title}."


class BrowserAgent:
    """Wraps browser-use for one-shot interactive instructions."""

    def __init__(self, llm, browser_context):
        self._llm = llm
        self._context = browser_context

    async def execute(self, user_prompt: str) -> str | None:
        instruction = (
            f"NEW INDEPENDENT TASK — ignore and forget any previous objective, retailer, "
            f"product, or topic you may have been working on before. The ONLY thing you must "
            f"do now is: '{user_prompt}'. "
            f"Do not close the page or open unnecessary tabs. Do not continue any earlier task."
        )
        agent = Agent(
            task=instruction,
            llm=self._llm,
            browser_context=self._context,
            use_vision=False,
            enable_memory=False,  # prevents cross-task context/objective bleeding between commands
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

    async def get_full_page_text(self) -> str:
        """
        Full page text via document.body.innerText — this includes ALL content
        (above and below the fold), unlike what the agent visually 'sees' in a
        single viewport screenshot or a truncated action result.
        """
        page = await self._context.get_current_page()
        if not page:
            return ""
        try:
            return await page.evaluate("() => document.body.innerText")
        except Exception as e:
            log.error(f"❌ Erreur lors de la récupération du contenu complet de la page : {e}")
            return ""


async def get_input(prompt: str) -> str:
    """Non-blocking input() so we never freeze the event loop."""
    return await asyncio.to_thread(input, prompt)


VOICE_ON_COMMANDS = {"voice on", "voix on", "mode vocal", "active le micro"}
VOICE_OFF_COMMANDS = {"voice off", "voix off", "mode texte", "desactive le micro", "désactive le micro"}
SUMMARY_COMMANDS = {"resume", "résumé", "resume la page", "résumé de la page", "summary", "summarize"}


async def main():
    nvidia_key, firecrawl_key = load_api_keys()

    log.info(f"browser-use: {importlib.metadata.version('browser-use')}")
    log.info("Installation OK ✅")

    llm = NvidiaChatModel(api_key=nvidia_key, model_name=CFG.nvidia_model)
    log.info(f"LLM NVIDIA ({CFG.nvidia_model}) ready ✅")

    search_agent = SearchAgent(firecrawl_key)
    log.info("Firecrawl ready ✅")

    log.info("🎙️  Initialisation du micro (calibration du bruit ambiant)...")
    voice = VoiceInterface()
    log.info("Voix ready ✅")

    browser = Browser(
        config=BrowserConfig(
            headless=CFG.headless,
            user_data_dir=CFG.user_data_dir,
            chrome_instance_path=None,
        )
    )
    log.info("Browser ready ✅")

    voice_mode = False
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
        log.info("   'resume' / 'résumé' → résumer toute la page actuelle (même hors écran)")
        log.info("   'voice on' / 'mode vocal'  → parler au micro")
        log.info("   'voice off' / 'mode texte' → revenir au clavier")
        log.info("   Toute autre commande pilote le navigateur via NVIDIA LLM.")
        log.info("   'exit' / 'quit' pour fermer.")
        log.info("==========================================\n")

        while True:
            log.info("\n" + "=" * 50)
            log.info(await browser_agent.status_line())
            log.info(f"🎛️  Mode : {'🎙️ Vocal' if voice_mode else '⌨️ Texte'}")
            log.info("=" * 50)

            if voice_mode:
                prompt = await voice.listen()
                if prompt is None:
                    continue
            else:
                prompt = await get_input("\n🤖 Que voulez-vous faire ? : ")

            normalized = prompt.strip().lower()

            if normalized in {"exit", "quit"}:
                log.info("Fermeture du navigateur... Au revoir !")
                if voice_mode:
                    await voice.speak("Au revoir !")
                break

            if not normalized:
                continue

            if normalized in VOICE_ON_COMMANDS:
                voice_mode = True
                log.info("🎙️  Mode vocal activé.")
                await voice.speak("Mode vocal activé. Je vous écoute.")
                continue

            if normalized in VOICE_OFF_COMMANDS:
                voice_mode = False
                log.info("⌨️  Mode texte activé.")
                continue

            if normalized in SUMMARY_COMMANDS:
                full_text = await browser_agent.get_full_page_text()
                summary = summarize_page_content(full_text, nvidia_key, CFG.nvidia_model)
                if summary:
                    log.info(f"\n📝 Résumé de la page : {summary}")
                    if voice_mode:
                        await voice.speak(summary)
                else:
                    log.info("Impossible de résumer la page actuelle.")
                continue

            search = parse_search_command(prompt)
            if search:
                query, limit = search
                summary = await search_agent.search(query, limit)
                if voice_mode:
                    await voice.speak(summary)
                continue

            log.info("\n⏳ Exécution de l'action via le navigateur...")
            result = await browser_agent.execute(prompt)
            if result:
                log.info(f"✅ Résultat : {result}")
                if voice_mode:
                    await voice.speak(result)

    except KeyboardInterrupt:
        log.info("\nInterruption clavier détectée, fermeture...")
    finally:
        if browser_context:
            await browser_context.close()
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
