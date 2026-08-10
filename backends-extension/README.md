# Navi extension backend

FastAPI API for the **Plasmo Chrome extension** (default port **8001**).

Reuses agent code from `../backends/` but loads **its own `.env`** so OpenRouter/Mistral quotas stay separate from mobile.

## Run

```bash
cd backends-extension
cp .env.example .env
# fill OPENROUTER_API_KEY + MISTRAL_API_KEY (OpenRouter primary, Mistral fallback)

uvicorn main:app --reload --host 0.0.0.0 --port 8001
```

Point the extension at this server:

```env
# apps/extension/.env
PLASMO_PUBLIC_NAVI_API_URL=http://127.0.0.1:8001
```

## Files

| Path | Role |
|------|------|
| `main.py` | Extension FastAPI app; `NAVI_SURFACE=extension` |
| `.env` | Extension LLM keys (gitignored) |
| `.env.example` | Template (safe to commit) |

## Routes

Same `/api/v1` shape as mobile: `/chat`, `/web/analyze`, `/browser/plan`, `/voice/*`, `/extension/*`, `/capabilities/sync`, `/profile/me`, `/health`.
