# 🤖 Interactive Voice Browser Agent

An interactive command-line agent that combines:
- 🌐 **[browser-use](https://github.com/browser-use/browser-use)** for LLM-driven browser automation (click, type, navigate, scroll...)
- 🔎 **[Firecrawl](https://www.firecrawl.dev/)** for fast web search (no LLM required)
- 🧠 A custom **NVIDIA NIM** LLM backend (`integrate.api.nvidia.com`) driving the browser agent
- 🎙️ **Voice mode**: talk to the agent via microphone, get spoken responses back
- 📝 On-demand full-page summarization (reads the entire page, not just what's visible on screen)

Everything runs from a single Python script with a simple text/voice REPL loop.

---

## Features

| Feature | Command |
|---|---|
| Web search via Firecrawl (no browser, no LLM) | `search: <query>` or `recherche: <query>` |
| Limit search results | `search: <query> \| 10` |
| Full-page summary (includes off-screen content) | `resume` / `résumé` |
| Switch to voice mode (microphone input + spoken replies) | `voice on` / `mode vocal` |
| Switch back to keyboard | `voice off` / `mode texte` |
| Any other command | Routed to the browser agent (navigate, click, fill forms, etc.) |
| Quit | `exit` / `quit` |

Each browser command is treated as a fresh, independent task — the agent is explicitly told to disregard any earlier objective, avoiding "context bleed" between unrelated commands.

---

## Requirements

- Python 3.10+
- Google Chrome / Chromium (installed automatically by Playwright)
- A microphone (for voice mode)
- API keys:
  - [NVIDIA API key](https://build.nvidia.com/) (`nvapi-...`)
  - [Firecrawl API key](https://www.firecrawl.dev/) (`fc-...`)

---

## Installation

```bash
# 1. Clone the repo
git clone https://github.com/<your-username>/<your-repo>.git
cd <your-repo>

# 2. Create and activate a virtual environment
python -m venv venv
# Windows:
venv\Scripts\activate
# macOS/Linux:
source venv/bin/activate

# 3. Install dependencies
pip install browser-use firecrawl-py langchain-core requests json-repair pyttsx3 SpeechRecognition pyaudio

# 4. Install Playwright's browser binaries
playwright install chromium
```

### `pyaudio` on Windows

`pyaudio` sometimes fails to build from source on Windows. If `pip install pyaudio` fails:

```bash
pip install pipwin
pipwin install pyaudio
```

---

## Configuration

Open `interactive_agent_voice.py` and set your API keys near the top of the file:

```python
NVIDIA_API_KEY = "nvapi-..."
FIRECRAWL_API_KEY = "fc-..."
```

> ⚠️ **Do not commit real API keys to a public repository.** If you plan to push this to GitHub, either:
> - keep the repo private, or
> - switch to loading keys from environment variables / a `.env` file (add `.env` to `.gitignore`), or
> - use [GitHub secret scanning](https://docs.github.com/en/code-security/secret-scanning) and rotate any key that gets exposed.

Other tunables live in the `Config` dataclass:

```python
@dataclass(frozen=True)
class Config:
    nvidia_model: str = "google/diffusiongemma-26b-a4b-it"
    max_agent_steps: int = 6        # steps allowed per browser command
    default_search_limit: int = 5   # default number of Firecrawl results
    headless: bool = False          # run Chrome headless or visible
    voice_language: str = "fr-FR"   # speech recognition language
    tts_rate: int = 175             # words per minute for text-to-speech
```

---

## Usage

```bash
python interactive_agent_voice.py
```

Example session:

```
🤖 Que voulez-vous faire ? : search: NVIDIA RTX 5090 price | 5
🔎 Recherche Firecrawl : 'NVIDIA RTX 5090 price' (limit=5)
[1] GeForce RTX 5090 Graphics Cards
    https://www.nvidia.com/en-us/geforce/graphics-cards/50-series/rtx-5090/
...

🤖 Que voulez-vous faire ? : go to nvidia.com
⏳ Exécution de l'action via le navigateur...
✅ Résultat : Navigated to https://www.nvidia.com

🤖 Que voulez-vous faire ? : resume
📝 Résumé de la page : ...

🤖 Que voulez-vous faire ? : voice on
🎙️ Mode vocal activé. Je vous écoute.
🗣️  Vous avez dit : clique sur le lien shop
```

---

## Architecture

```
┌────────────────────┐
│   Interactive REPL   │  ← text or voice input
└─────────┬───────────┘
          │
  ┌───────┴────────┐
  │  command router  │
  └───┬─────────┬────┘
      │         │
┌─────▼───┐ ┌───▼──────────────┐
│ Firecrawl│ │  browser-use Agent │
│  search  │ │  (NvidiaChatModel)  │
└──────────┘ └────────┬───────────┘
                       │
              ┌────────▼─────────┐
              │  Playwright/Chrome │
              └───────────────────┘
```

- **`NvidiaChatModel`**: a minimal LangChain-compatible wrapper (`BaseChatModel`) around NVIDIA's OpenAI-compatible chat completions endpoint. It includes:
  - Automatic **JSON repair** for slightly malformed model output (missing braces/commas), guarded so it never touches plain-text responses.
  - **Schema patching** for known incomplete-but-valid action payloads (e.g. `extract_content` missing `should_strip_link_urls`).
  - **Client-side throttling + retry/backoff on HTTP 429** so rate limits don't crash a step.
- **`SearchAgent`**: thin async wrapper around the Firecrawl SDK, run off the event loop via `asyncio.to_thread`.
- **`BrowserAgent`**: wraps `browser-use`'s `Agent`, creating a fresh instance per command with `enable_memory=False` and an explicit "ignore any previous objective" instruction, to keep unrelated commands isolated from each other.
- **`VoiceInterface`**: `SpeechRecognition` (Google's free STT, needs internet) + `pyttsx3` (fully offline TTS via SAPI5 on Windows).

---

## Troubleshooting

**`ImportError: cannot import name 'Firecrawl' from partially initialized module 'firecrawl'`**
Your script is named `firecrawl.py`, which shadows the installed package. Rename it.

**`playwright._impl._errors.Error: Page.goto: net::ERR_CONNECTION_CLOSED` / `ERR_SOCKET_NOT_CONNECTED`**
Usually a locked/corrupted persistent Chrome profile, or a firewall/VPN/antivirus blocking the automated browser. Try:
```bash
rm -rf browser_profile   # or Remove-Item -Recurse -Force browser_profile on Windows
playwright install chromium
```

**`WARNING Failed to parse model output` / malformed JSON**
The LLM occasionally emits syntax errors in its structured output. This is mitigated by the built-in JSON repair, but a less "tool-call-trained" model will produce these more often than models like GPT-4 or Gemini.

**`429 Client Error: Too Many Requests`**
You've hit your NVIDIA API rate limit. The script retries with exponential backoff automatically, but frequent 429s usually mean your account tier has a low quota — check your usage on the [NVIDIA build console](https://build.nvidia.com/).

**The agent keeps referencing an unrelated previous task**
Make sure `enable_memory=False` is set on the `Agent(...)` call in `BrowserAgent.execute` — this is the main guard against cross-command context bleed.

---

## Disclaimer

This project uses browser automation to interact with live websites on your behalf. Use responsibly and in accordance with the terms of service of any site you automate. API keys are billed by their respective providers (NVIDIA, Firecrawl) — monitor your usage.

## License

MIT (or your license of choice — update this section before publishing).
