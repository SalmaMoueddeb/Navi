# Agent8 prototypes — DEPRECATED

These files (`last.py`, `gemini.py`, `nvidia.py`, `navi.py`, `interactive.py`,
`app.py`, `test.py`) are early experiments. Production planning lives in:

- `backends/browser_planner.py` (Agent 8 planner)
- `backends/routers/browser.py` (`POST /api/v1/browser/plan`)
- `apps/mobile/services/NaviBrowserAgent.js` (on-device execution loop)

Do not import these prototypes from production code. They are kept only for
historical reference and will be removed in a later cleanup once no local
scripts depend on them.
