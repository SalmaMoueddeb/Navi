# Navi

AI accessibility assistant — technology adapts to people, not the other way around.  

## Apps

| App | Path | API |
|-----|------|-----|
| Mobile (Expo) | [`apps/mobile`](apps/mobile) | [`backends`](backends) → `:8000` |
| Web extension (Plasmo) | [`apps/extension`](apps/extension) | [`backends-extension`](backends-extension) → `:8001` |

Each client has its **own backend process and LLM keys** so quotas do not collide.

## Quick start

```bash
# Mobile API
cd backends && uvicorn main:app --reload --port 8000

# Extension API (separate .env)
cd backends-extension && uvicorn main:app --reload --port 8001

# Mobile app
cd apps/mobile && npx expo start

# Extension
cd apps/extension && npm run dev
```

## Docs

- [`apps/mobile/README.md`](apps/mobile/README.md) — mobile file map
- [`apps/extension/README.md`](apps/extension/README.md) — extension file map
- [`backends/README.md`](backends/README.md) — mobile API
- [`backends-extension/README.md`](backends-extension/README.md) — extension API

## License

Apache 2.0 — see [LICENSE](LICENSE).
