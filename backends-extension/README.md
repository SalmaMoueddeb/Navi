# Navi extension backend

FastAPI API for the **Plasmo Chrome extension** (default port **8002** in this workspace).

Reuses agent code from `../backends/` but loads **its own `.env`** so OpenRouter/Mistral quotas stay separate from mobile.

## Run

Use the shared venv from `../backends/.venv` (recommended):

```powershell
cd ..\backends
.\.venv\Scripts\Activate.ps1

cd ..\backends-extension
cp .env.example .env
# fill OPENROUTER_API_KEY + MISTRAL_API_KEY

# If `uvicorn` fails after moving the project folder, use:
python -m uvicorn main:app --reload --host 0.0.0.0 --port 8002
```

Point the extension at this server:

```env
# apps/extension/.env
PLASMO_PUBLIC_NAVI_API_URL=http://127.0.0.1:8002
```

### Live browser agent (bêta, optional)

Requires packages in the same venv:

```powershell
pip install langchain-openai browser-use
python -m playwright install chromium
```

Uses **OpenRouter** `google/gemini-2.5-flash` (`OPENROUTER_MODEL_FLASH` in `.env`).

## Files

| Path | Role |
|------|------|
| `main.py` | Extension FastAPI app; `NAVI_SURFACE=extension` |
| `.env` | Extension LLM keys (gitignored) |
| `.env.example` | Template (safe to commit) |

## Routes

| Route | Role |
|-------|------|
| `/api/v1/chat` | Agent 3 + 5 chat (SSE) |
| `/api/v1/browser/plan` | Agent 8 DOM planner |
| `/api/v1/agent-live/start` | Live browser session (browser_use) |
| `/api/v1/agent-live/stream/{id}` | Live agent SSE log |
| `/api/v1/agent-live/stop/{id}` | Kill switch |
| `/api/v1/web/analyze` | Agent 6 |
| `/api/v1/voice/*` | STT/TTS |
| `/api/v1/extension/*` | Search, résumé |
| `/api/v1/capabilities/sync` | Profiling + adaptation proposal |
| `/api/v1/profile/me` | Profile + adaptation |
| `/health` | Status + agent probes |
