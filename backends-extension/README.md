# Navi extension backend

FastAPI API for the **Plasmo Chrome extension** (default port **8001**).

Reuses agent code from [`../backends/`](../backends/) but loads **its own `.env`** so Mistral/Groq/Gemini quotas stay separate from mobile.

## Run

```bash
cd backends-extension
cp .env.example .env
# fill LLM keys (different from backends/.env)

# from repo: needs backends/ on PYTHONPATH (main.py adds it)
uvicorn main:app --reload --host 0.0.0.0 --port 8001
```

Point the extension at this server:

```env
# apps/extension/.env
PLASMO_PUBLIC_NAVI_API_URL=http://127.0.0.1:8001
```

## What the files are

| Path | Role |
|------|------|
| `main.py` | Extension FastAPI app; forces `NAVI_SURFACE=extension` |
| `.env` | Extension LLM keys (+ optional Supabase overrides) |
| `.env.example` | Template (safe to commit) |
| `.gitignore` | Ignores `.env` |

Shared routers/services live under `backends/` (imported at runtime):

- `routers/chat.py`, `web.py`, `browser.py`, `voice.py`, `profile.py`, `capabilities.py`
- `routers/extension_agent.py` — `/api/v1/extension/search` + `/resume`
- `extension_services.py` — Firecrawl search, page résumé, Voxtral TTS

## Routes (same `/api/v1` shape as mobile)

| Method | Path | Use |
|--------|------|-----|
| POST | `/chat` | Agent 5 / assistant |
| POST | `/web/analyze` | Agent 6 |
| POST | `/browser/plan` | Agent 8 (tab executor on the client) |
| POST | `/voice/transcribe` | Voxtral STT |
| POST | `/voice/speak` | Voxtral TTS |
| POST | `/extension/search` | Firecrawl |
| POST | `/extension/resume` | Page summary |
| POST | `/capabilities/sync` | Auto-detect rates |
| GET | `/profile/me` | Adaptation + preferences |
| GET | `/health` | `{ "surface": "extension", ... }` |
