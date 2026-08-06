# Navi mobile (Expo)

React Native / Expo app: browser WebView, voice, mini-games, capability sync, two-layer adaptation.

Talks to **`backends/`** (port **8000**). The Chrome extension uses a different API (`backends-extension`, port 8001).

## Run

```bash
# Terminal 1 — mobile API
cd backends
uvicorn main:app --reload --host 0.0.0.0 --port 8000

# Terminal 2 — Expo
cd apps/mobile
cp .env.example .env   # EXPO_PUBLIC_NAVI_API_URL=http://<LAN-IP>:8000
npm install
npx expo start
```

## What the files are

| Path | Role |
|------|------|
| `app/` | Expo Router screens (tabs: chat, browser, compte, …) |
| `app/(tabs)/compte.js` | Account + prefs + `__DEV__` capability lab |
| `components/` | UI: chat dock, voice, WebView agent scripts, mini-games |
| `components/webview/naviAgentScripts.js` | In-page refs / actions for Agent 8 |
| `lib/` | Supabase, API client, adaptation provider, config |
| `lib/NaviAdaptationProvider.js` | Preferences + proposal + executed adaptation tokens |
| `services/` | Agents, sync queue, voice (Voxtral), user-state auto-detect |
| `services/NaviBrowserAgent.js` | Mobile browse loop (chat → analyze → plan) |
| `services/NaviUserStateAgent.js` | Passive tremor / touch / zoom sampling |
| `services/NaviCapabilitySync.js` | Capability rows → `/capabilities/sync` |
| `services/calculations/` | Tremor, scoring, local adaptation (mirrors backend) |
| `services/voice/` | Voxtral STT helpers |
| `constants/` | Palette, fonts, adaptive tokens |
| `mascot_mini_games_docs/` | Schema docs + sample game output |
| `plugins/` | Expo config plugins |
| `.env` / `.env.example` | `EXPO_PUBLIC_*` only (no service-role / LLM keys) |
| `AGENTS.md` / `CLAUDE.md` | Agent notes for contributors |

## Backend

See [`../../backends/README.md`](../../backends/README.md).
