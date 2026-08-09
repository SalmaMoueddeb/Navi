# Navi web extension (Plasmo)

Chrome MV3 extension: pastel widget, **Hey Navi**, Voxtral, Agent5/6/8 tab actions, capability auto-detect.

Talks to **`backends-extension`** (port **8001**), not the mobile backend.

## Run

```bash
# Terminal 1 — extension API
cd backends-extension
uvicorn main:app --reload --reload-dir . --reload-dir ../backends --port 8001

# Terminal 2 — Plasmo
cd apps/extension
  # PLASMO_PUBLIC_NAVI_API_URL=http://127.0.0.1:8001
npm install
npm run dev
```

Load `build/chrome-mv3-dev` in `chrome://extensions` (Developer mode → Load unpacked).

## What the files are

| Path | Role |
|------|------|
| `popup.tsx` | Extension popup: Supabase login, Hey Navi wake toggle, mic permission |
| `background.ts` | Service worker: commands, capability sync relay, wake broadcast |
| `contents/widget.tsx` | Floating bubble + chat/voice panel on every page |
| `contents/auto-detect.ts` | Passive mistap / zoom / hesitation → sync |
| `lib/api.ts` | HTTP client (`X-Navi-Client: extension`) |
| `lib/storage.ts` | `chrome.storage` via `@plasmohq/storage` |
| `lib/pageBridge.ts` | Snapshot, React-safe type/fill (custom hosts), page CSS adaptation |
| `lib/agentLoop.ts` | Chat → Agent6 → `/browser/plan` → re-snapshot loop (Agent8 intent) |
| `style.css` | Pastel tokens + bundled fonts (CSP-safe, no Google Fonts) |
| `mockups/` | HTML mockup reference for UI diffs |
| `assets/icon.png` | Extension icon |
| `package.json` | Plasmo scripts + manifest permissions |
| `.env` / `.env.example` | Public API URL + Supabase anon (no LLM keys) |
| `../extension-legacy/` | Old vanilla MV3 (archived) |

## Agent8

Production “Agent8” for the extension is **`browser_planner` + the tab executor** (`pageBridge` / `agentLoop`), not the Streamlit `backends/Agent8/last.py` lab (browser_use). Search/résumé helpers live under `/api/v1/extension/*`.

## Adaptation

Capabilities sync can send a `page_extract` from the active tab. Accept a proposal (or use `adaptationMode: "auto"`) to inject chrome + `page_adaptation` CSS on the host page.

## Backend

See [`../../backends-extension/README.md`](../../backends-extension/README.md).
