# Intégration base de données — App mobile + extension web

Discussion d'architecture pour connecter l'agent de détection on-device (mobile), l'extension
web, et les résultats des mini-jeux dans une base partagée, en support d'une adaptation continue
basée sur l'évolution de l'état de l'utilisateur.

---

## 1. Pourquoi ce design (raisonnement derrière le schéma)

Le schéma existant (`user_profiles` / `capability_types` / `capabilities`) est un bon design
pour **l'état courant** — une ligne par (utilisateur, type de capacité), rapide à lire, simple à
faire consommer par l'app pour décider quelle adaptation appliquer. Mais il manque une pièce
structurelle : **rien ne garde l'historique**. Si `capabilities.value` est écrasé à chaque mise
à jour, tu ne peux jamais :

- recalculer une tendance a posteriori (le calcul `performanceDriftOverTime` déjà fait côté
  device a besoin d'un historique, pas d'un point unique) ;
- auditer *pourquoi* une adaptation a été déclenchée à un instant donné ;
- ajouter un nouveau `capability_type` plus tard et le recalculer sur des données passées.

D'où l'ajout de `capability_observations` : un **journal append-only** (event log) dont
`capabilities` devient la vue matérialisée — exactement la même relation qu'entre un event log
et un read model. `capabilities` reste la table "chaude" que l'app/l'extension lisent pour
décider de l'adaptation ; `capability_observations` est la table "froide" qui sert à recalculer
la tendance et à auditer.

Les deux autres ajouts (`user_devices`, `minigame_sessions`/`minigame_results`,
`auto_detection_events`) répondent chacun à un besoin précis :

- **`user_devices`** : parce que "app mobile" et "extension web" n'ont pas les mêmes capteurs
  disponibles (pas d'accéléromètre dans un navigateur), il faut savoir qui a produit quoi pour
  interpréter correctement une valeur `null` (capteur absent) vs. `false` (capteur présent, rien
  détecté).
- **`minigame_sessions`/`minigame_results`** : reflète exactement la forme de
  `output_salma.json` que tu produis déjà côté client — aucune transformation nécessaire à
  l'écriture.
- **`auto_detection_events`** : reçoit uniquement les échantillons qui ont déjà franchi le seuil
  de "différence significative" (voir section 3) — ce n'est pas une table qui reçoit un flux
  brut en continu.

---

## 2. Discussion — où doit se faire le filtrage "grosse différence" ?

C'est la question de design la plus importante de ce que tu décris, et elle mérite d'être
tranchée explicitement avant d'écrire le code d'intégration.

### Option A — filtrage uniquement côté client (agent mobile / extension)

L'agent garde son propre dernier échantillon en cache local et décide localement si le nouveau
échantillon est "assez différent" pour justifier un envoi réseau (c'est déjà ce que fait
`hasSampleChanged` dans le plan de l'agent mobile).

**Problème** : l'app mobile et l'extension web ont chacune leur propre cache local. Si
l'app mobile envoie une mise à jour, l'extension ne le sait pas — son propre "dernier
échantillon connu" reste l'ancien. Résultat : l'extension pourrait décider qu'un signal n'est
"pas assez différent" pour être envoyé, alors qu'il représente en fait un changement réel par
rapport à l'état global déjà en base (mis à jour entre-temps par le mobile).

### Option B — filtrage uniquement côté serveur

Le client envoie systématiquement chaque échantillon local significatif (après son propre
premier filtre bon marché, pour ne pas gaspiller de batterie/réseau sur du bruit évident), et
c'est le serveur qui décide, **en comparant à la dernière valeur réellement persistée en base
pour cet utilisateur** (peu importe quelle surface l'a écrite), si ça justifie une nouvelle ligne
dans `auto_detection_events` et une mise à jour de `capabilities`.

**Avantage** : la base de référence pour "différent de quoi ?" est unique et partagée — plus de
problème de désynchronisation entre les caches locaux des deux surfaces.

### Recommandation : hybride, avec le serveur comme autorité

- **Côté client** : un premier filtre bon marché, purement local, pour éviter d'envoyer une
  requête réseau pour un échantillon manifestement inchangé (économie de batterie/données —
  logique déjà bonne dans le plan mobile).
- **Côté serveur** : la décision *faisant autorité* de persister ou non se fait en comparant le
  nouvel échantillon à la dernière ligne de `capabilities` (ou au dernier
  `auto_detection_events` du même `capability_type`) — pas au cache local du device émetteur.

Ça résout le problème de cohérence multi-surface sans perdre le bénéfice batterie du filtrage
client.

---

## 3. Flux de données (vue d'ensemble)

```
Agent mobile (on-device)          Extension web (background script)
        │                                    │
        │  filtre local bon marché           │  filtre local bon marché
        │  (évite l'envoi si rien de neuf)   │
        ▼                                    ▼
              POST auto-detection-event / minigame-result
                            │
                            ▼
                 Backend (Edge Function / API)
                            │
          compare à la dernière valeur persistée en base
          pour cet (user_id, capability_type) — PAS au cache
          local de l'appareil émetteur
                            │
              différence significative ? ──── non ──► rien n'est écrit
                            │ oui
                            ▼
         INSERT auto_detection_events (ou minigame_results)
                            │
                            ▼
         INSERT capability_observations (append-only)
                            │
                            ▼
     recalcul du rollup → UPSERT capabilities (valeur + trend)
                            │
                            ▼
      si le trend franchit un seuil d'adaptation → UPDATE
      user_profiles.adaptation
                            │
                            ▼
      Supabase Realtime pousse la mise à jour de `capabilities`/
      `user_profiles` vers toute surface connectée (app + extension)
      → synchronisation quasi temps réel sans polling
```

---

## 4. Database Integration Architecture Summary

| Table | Rôle | Écrite par | Lue par | Fréquence d'écriture |
|---|---|---|---|---|
| `user_profiles` | Profil + état d'adaptation actif (jsonb) | Backend (après rollup) | App mobile + extension, à chaque lancement/sync | Rare (uniquement si l'adaptation change) |
| `user_devices` | Provenance des données (mobile/extension) | App mobile + extension, à la connexion | Backend (pour interpréter les capteurs disponibles) | À chaque nouvelle session device |
| `capability_types` | Registre des types de signaux (lookup) | Migration/seed | Toutes les autres tables (FK) | Quasi jamais après le seed initial |
| `capabilities` | Valeur courante + tendance, par capacité | Backend (rollup depuis `capability_observations`) | App mobile + extension (lecture rapide pour décider l'UI) | À chaque observation significative |
| `capability_observations` | Historique brut, append-only | Backend, après validation "différence significative" | Backend (calcul de tendance), outils d'audit | À chaque événement retenu |
| `minigame_sessions` / `minigame_results` | Résultats des 4 mini-jeux | App mobile, en fin de session/jeu | Backend (extraction vers `capability_observations`), dashboards d'analyse | Occasionnelle (sessions de jeu, pas continu) |
| `auto_detection_events` | Échantillons de détection passive retenus | App mobile + extension, via le backend | Backend (calcul de tendance), audit | Peu fréquent — seulement sur "grosse différence" |

---

## 5. Recommandations complémentaires

### Idempotence et retries réseau
Le mobile et l'extension enverront parfois en conditions réseau instables. La contrainte
`UNIQUE (device_id, client_sample_id)` sur `auto_detection_events` (et `(session_id, game_id)`
sur `minigame_results`) évite qu'un retry après timeout ne double-compte un événement.

### Versioning du payload
Ajoute un champ `payload_version` (ou équivalent dans `raw_payload`) dès maintenant. Le format
`auto-detection.json` que tu m'as montré est déjà plus riche que celui du plan mobile précédent
(champs `a11y`, `surfaces`, sous-scores par domaine) — la forme va continuer à évoluer, et sans
version explicite, un historique mélangera des formats incompatibles sans moyen de le détecter
à la lecture.

### Harmonisation des noms de champs entre sources
Tu as actuellement deux conventions différentes pour des concepts proches :
- mini-jeux : `tapMissCount` (compte brut)
- auto-détection : `misTapRate` (taux normalisé)

Avant de les faire converger vers les mêmes lignes de `capability_observations`, décide d'une
convention unique (recommandation : toujours normaliser en taux/ratio 0–1 au moment de l'écriture
dans `capability_observations`, même si `data`/`raw_payload` garde le compte brut d'origine pour
l'audit).

### Rétention et croissance
- `minigame_results` : volume faible (sessions occasionnelles), pas de politique de purge
  nécessaire à court terme.
- `auto_detection_events` : déjà filtré en amont, mais prévoir une politique de rétention (ex :
  garder le détail 90 jours, puis ne conserver que les agrégats déjà remontés dans
  `capability_observations`) pour éviter une croissance illimitée de `raw_payload`.
- `capability_observations` : c'est la table destinée à grossir le plus sur le long terme.
  Prévoir dès maintenant soit un partitionnement par mois, soit une dégradation progressive
  (garder le détail des N dernières observations, puis ne garder que des moyennes
  hebdomadaires au-delà) — le même principe de dégradation déjà recommandé pour l'historique
  on-device du plan mobile.

### Confidentialité
Ces tables contiennent un profil comportemental sensible (tremblement, difficulté de lecture,
struggle score). Au-delà du RLS déjà activé dans le schéma :
- limite l'accès à `raw_payload` (colonne la plus détaillée) à une politique plus stricte que le
  reste de la ligne si ton besoin d'audit ne nécessite pas un accès large ;
- prévoir un chemin d'export/suppression à la demande de l'utilisateur (droit à l'effacement),
  cohérent avec le cadrage déjà établi ("signal UX, pas surveillance") — un simple
  `DELETE ... WHERE user_id = ...` en cascade sur ces tables suffit techniquement, mais il faut
  l'exposer comme fonctionnalité produit, pas seulement comme capacité technique.

### Synchronisation temps réel entre surfaces
Recommandation : abonner l'app mobile et l'extension aux changements Supabase Realtime sur
`capabilities` et `user_profiles` uniquement — pas sur `auto_detection_events` ni
`capability_observations`, qui sont trop bruyantes et n'intéressent pas directement le rendu
UI. C'est cohérent avec le flux décrit en section 3 : les deux surfaces n'ont besoin de
connaître que le résultat du rollup, pas chaque observation brute individuelle.

### Capacités composites (à garder en tête, pas à construire tout de suite)
Certains signaux proviennent de plusieurs sources différentes pour un même concept — ex.
`motor_precision` pourrait être alimenté à la fois par `follow-path.dragPrecision` (mini-jeu) et
`auto-detection.motor.score` (passif). Le schéma actuel permet déjà ça nativement : les deux
sources écrivent simplement des lignes différentes dans `capability_observations` avec le même
`capability_type_id`, et le rollup qui alimente `capabilities` les combine (moyenne pondérée,
ou poids plus fort pour les mini-jeux qui sont des mesures actives/contrôlées vs. le passif plus
bruité). Pas besoin de table supplémentaire pour ça — juste une décision de pondération dans la
logique de rollup, à documenter séparément quand tu l'implémenteras.

---

## Questions ouvertes à trancher ensemble

1. **Fréquence du rollup `capabilities`** : recalcul à chaque insertion dans
   `capability_observations` (via trigger Postgres) ou en job périodique (Edge Function toutes
   les X minutes) ? Un trigger est plus réactif mais couple le calcul de tendance à la latence
   d'écriture ; un job périodique découple les deux mais introduit un délai de propagation.
2. **Seuil de "différence significative"** : uniforme pour tous les `capability_type`, ou
   configurable par type (le tremblement pourrait mériter un seuil plus sensible que le confort
   de lecture, par exemple) ? Le schéma n'impose rien ici — à ajouter comme colonne
   `change_threshold` sur `capability_types` si tu veux le piloter par type plutôt qu'en dur dans
   le code.
3. **Pondération mini-jeu vs. passif** dans le rollup composite — à documenter une fois que tu
   auras des données réelles des deux sources pour calibrer.
