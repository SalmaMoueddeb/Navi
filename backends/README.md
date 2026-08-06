# Navi mobile backend

FastAPI API for the **Expo mobile app** (default port **8000**).

The Chrome extension has its own process: [`../backends-extension/`](../backends-extension/).

## Run

```bash
cd backends
# .env = mobile LLM keys + Supabase
uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

## What the files are

| Path | Role |
|------|------|
| `main.py` | Mobile FastAPI app (no extension-only routes) |
| `config.py` | Env + models; loads `backends/.env` only for mobile |
| `auth.py` | Supabase JWT / Auth API |
| `database.py` | Profiles, capabilities, adaptations |
| `mistral_client.py` / `groq_client.py` / `gemini_client.py` | LLM clients + key slots |
| `navi_client.py` | `mobile` vs `extension` client context |
| `browser_planner.py` / `vision_planner.py` | Agent 8 next-step planner |
| `adaptation.py` / `adaptation_agent.py` / `profiling.py` | Two-layer adaptation + Agent 4 |
| `extension_services.py` | Shared helpers (search/résumé/TTS) used by extension process |
| `crawl_hints.py` | Firecrawl hints |
| `routers/chat.py` | Agent 5 + chat stream |
| `routers/web.py` | Agent 6 page analyze |
| `routers/browser.py` | Agent 8 `/browser/plan` |
| `routers/voice.py` | Voxtral STT (+ TTS used by extension) |
| `routers/profile.py` / `capabilities.py` | Profile + capability sync |
| `routers/extension_agent.py` | Extension search/résumé (mounted only in `backends-extension`) |
| `Agent3/` … `Agent8/` | Agent implementations / prototypes |
| `parsers/` | Mini-games, struggle → capability rows |
| `migrations/` | SQL (e.g. capability allowlist) |
| `tests/` | Pytest suite |
| `.env` | **Mobile** secrets (never commit) |

## Mobile vs extension

| | Mobile (`backends/`) | Extension (`backends-extension/`) |
|--|----------------------|-------------------------------------|
| Port | 8000 | 8001 |
| Env | `backends/.env` | `backends-extension/.env` |
| App | Expo | Plasmo Chrome extension |
