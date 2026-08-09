# Checklist démo BOFiP (mauvaise UX)

Scénario : `bofip.impots.gouv.fr` — recherche → ouvrir résultat → Adapter → expliquer.

## Avant la démo

- [ ] `OPENROUTER_API_KEY` renseignée dans `Navi/backends/.env` (modèle `moonshotai/kimi-k2.6`)
- [ ] Backend mobile démarré ; logs : `provider openrouter` si Gemini 429
- [ ] Adapter FAB libre après un run agent (`done` / `stopped`)

## Étapes live

| # | Action utilisateur | Attendu |
|---|--------------------|---------|
| 0 | Ouvrir bofip.impots.gouv.fr | Page **brute** (pas d’auto-adapt) |
| 1 | « Cherche prélèvement à la source de l’impôt sur le revenu » | Agent5 query complète ; recherche exécutée |
| 2 | « Ouvre le premier résultat » | Click résultat ; pas de re-search ; pas de boucle covered |
| 3 | « Adapte cette page » / FAB Adapter | Texte lisible, pas de casse layout ; résumé TTS |
| 4 | « Explique-moi simplement » | Relecture du résumé adapté (fidèle, pas inventé) |

## Logs utiles

- `[navi-agent] provider {"provider":"openrouter"}` — Kimi utilisé
- `[navi-adapt] adapt_auto_undo` / `suggest_reader` — filet sécurité
- `[navi-adapt] model_ok` avec `localOnly: true` → message « Adaptation basique… »
- `clutter_only_inject` en début de run autonome

## Hors démo

- Captcha / 503 site → message clair, pas de boucle plan
- Kimi **pas** dans la cascade adaptation
