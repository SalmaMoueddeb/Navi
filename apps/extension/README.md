# Navi Chrome extension (Plasmo)

In-tab Agent 8 (planner on API, DOM actuator in the current tab). Opaque side panel UI.

## Setup

```bash
# 1) Extension backend env (OpenRouter → Mistral)
cd backends-extension
cp .env.example .env

# 2) Plasmo public env — must match the uvicorn port
cd ../apps/extension
# PLASMO_PUBLIC_NAVI_API_URL=http://127.0.0.1:8002

# 3) Run API (activate backends/.venv first — see backends-extension/README.md)
cd ../../backends-extension
python -m uvicorn main:app --reload --host 0.0.0.0 --port 8002

# 4) Extension (restart after any .env change)
cd ../apps/extension
npm run dev
```

Load `build/chrome-mv3-dev` in `chrome://extensions` → click Reload after rebuild.

**If “Could not establish connection”:** open a normal http(s) page (e.g. google.com), press F5, reopen the Navi side panel. It does not work on `chrome://` or the empty new-tab page.

## Surfaces

| Surface | Role |
|---------|------|
| Side panel | Chat, voice, adaptation, agent log |
| FAB | Opens side panel; DOM snapshot/execute bridge |
| Popup | Login + Hey Navi |

## Agent flow

Chat (Agent5) → confirm → analyze (Agent6) → plan (Agent8) → act on **current tab**.

**Live browser (bêta):** side panel → Agent tab → « Navigateur automatisé ». Uses **OpenRouter** `google/gemini-2.5-flash` (`OPENROUTER_API_KEY` in `backends-extension/.env`) + `pip install browser-use langchain-openai` + `playwright install chromium`.

**Profile onboarding:** popup → « Configurer mon profil » or Adapt tab → syncs capabilities via `/capabilities/sync`.
