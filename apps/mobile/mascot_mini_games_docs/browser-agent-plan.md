# Plan — Agent navigateur (browser agent) dans le WebView

L'utilisateur parle au chat (« va sur mytek.tn », « cherche un PC gamer », « ajoute au panier »)
et l'agent **agit dans l'onglet WebView** pendant que l'utilisateur continue de parler.

Correspond au parcours « recherche web » du diagramme d'architecture : Agent 5 (comprendre le
besoin) → Agent 6 (chercher/analyser le site) → Agent 8 (automatiser l'action) → Agent 7 (adapter
la page).

Objectif visé : **actions complètes** (chercher, filtrer, cliquer, ajouter au panier, remplir).

---

## 1. Comment ça marche, en simple

Le chat et le WebView tournent **en parallèle**. Quand l'utilisateur donne une instruction :
1. l'agent **comprend** l'intention (« chercher un PC gamer sur ce site »),
2. il **regarde la page** actuelle du WebView (sa structure),
3. il **décide de l'action** (taper dans la recherche, cliquer un filtre, ajouter au panier),
4. il **exécute** l'action dans la page,
5. il **montre le résultat** à l'utilisateur, qui peut continuer à parler.

Techniquement, agir dans un WebView = **injecter du JavaScript** dans la page (remplir un champ,
cliquer un bouton) + parfois **charger une URL** directement (recherche via URL).

---

## 2. Les deux façons d'agir (à combiner)

| Méthode | Quand | Fiabilité |
|---|---|---|
| **URL directe** | Site connu dont on connaît le format (ex. recherche via `?q=...`) | Élevée — c'est le plus robuste |
| **Injection JavaScript** | Agir dans la page (taper, cliquer, filtrer, panier) sur n'importe quel site | Moyenne — dépend de la structure du site |

**Stratégie** : URL directe quand on la connaît (rapide, fiable), sinon injection JS pour agir
comme un humain dans la page.

---

## 3. Deux niveaux de sites (ta contrainte)

Vu que tu veux des **actions complètes**, viser « n'importe quel site » d'emblée serait trop
fragile. Approche en deux cercles :

### Cercle 1 — Sites connus (« adaptateurs » dédiés)
- Pour quelques sites cibles (ex. mytek.tn et 2-3 autres marchands tunisiens), on écrit un petit
  **adaptateur** qui sait précisément : quelle est la barre de recherche, comment filtrer, où est
  le bouton « ajouter au panier ».
- **Fiable**, parce qu'on connaît la structure du site.
- C'est là qu'on autorise les **actions complètes** (panier, remplissage).

### Cercle 2 — Sites inconnus (best-effort)
- Sur un site jamais vu, l'agent fait de son mieux : trouver la barre de recherche générique,
  taper, afficher les résultats.
- On **limite les actions** aux plus sûres (chercher, naviguer, lire) — **pas** d'ajout au panier
  ni de remplissage automatique, car sans connaître le site, le risque d'erreur est trop grand.

> Autrement dit : **actions complètes sur sites connus, recherche seulement sur sites inconnus.**
> On élargit le cercle 1 site par site au fil du temps.

---

## 4. Le pipeline d'une instruction

```
Utilisateur (chat) : "cherche un PC gamer sur mytek.tn"
        ↓
1. COMPRENDRE (Agent 5)   intention = rechercher ; cible = "PC gamer" ; site = mytek.tn
        ↓
2. LIRE LA PAGE           extraire la structure actuelle du WebView
                          (champs, boutons, liens) via JS
        ↓
3. CHOISIR L'ACTION (Agent 6/8)
                          site connu ? → adaptateur mytek
                          sinon → stratégie générique
        ↓
4. EXÉCUTER               injecter JS : taper "PC gamer" dans la recherche + valider
                          (ou charger l'URL de recherche directement)
        ↓
5. MONTRER                le WebView affiche les résultats ; l'agent résume dans le chat
        ↓
6. ADAPTER (Agent 7)      la page de résultats est adaptée au profil (gros texte…)
        ↓
   L'utilisateur continue : "filtre ceux à moins de 2000 dinars"  → retour à l'étape 1
```

---

## 5. Étapes clés en détail

### Comprendre l'intention (Agent 5)
- Un LLM transforme la phrase de l'utilisateur en **action structurée** :
  ```json
  { "action": "search", "target": "PC gamer", "site": "mytek.tn" }
  { "action": "filter", "criteria": "price < 2000" }
  { "action": "add_to_cart", "item": "le premier résultat" }
  ```

### Lire la page (le "voir")
- Injecter du JS qui extrait les éléments interactifs de la page (champs, boutons, liens) et leur
  texte → l'agent sait ce qui est disponible pour agir.
- Optionnel : un **Vision LLM** peut « regarder » une capture de la page si la structure HTML est
  trop confuse — même idée que pour le scanner de formulaires.

### Décider + exécuter (Agent 6/8)
- Site connu → suivre l'adaptateur (étapes précises connues).
- Site inconnu → heuristiques génériques (trouver l'input de recherche le plus probable, etc.).
- Exécuter via injection JS ou navigation URL.

### Montrer et rendre la main
- **Toujours afficher** ce que fait l'agent dans le WebView (pas d'action invisible).
- Résumer dans le chat (« J'ai trouvé 12 PC gamer, voici les moins chers »).
- L'utilisateur garde le contrôle : il peut reprendre la main à tout moment.

---

## 6. Ordre de construction conseillé

1. **v1 — Ouvrir + chercher via URL** sur sites connus. « va sur mytek.tn et cherche X » →
   charge l'URL de recherche. Simple, fiable, déjà bluffant.
2. **v2 — Lire la page + recherche générique** sur sites inconnus (best-effort).
3. **v3 — Actions dans la page** (cliquer, filtrer) via injection JS, sur sites connus d'abord.
4. **v4 — Actions complètes** (ajouter au panier) sur sites connus, avec **confirmation
   utilisateur** avant chaque action qui engage (panier, formulaire).
5. **v5 — Élargir** le cercle des sites connus.

Commencer par l'URL directe évite de se battre avec l'injection JS avant d'avoir une base qui
marche.

---

## 7. Points de vigilance (importants)

- **Actions qui engagent = confirmation obligatoire.** Ajouter au panier, remplir, valider un
  achat : l'agent **propose** et l'utilisateur **confirme**. Jamais d'achat ou d'envoi
  automatique sans validation explicite. C'est une règle de confiance non négociable.
- **Jamais d'action invisible** : l'utilisateur voit toujours le WebView agir. La transparence
  est ce qui rend l'agent acceptable.
- **Sites qui bloquent l'automatisation** : captchas, protections anti-bot. Prévoir un échec
  propre (« je n'ai pas pu agir sur ce site, voulez-vous le faire vous-même ? ») plutôt qu'un
  plantage.
- **Structure de site qui change** : les adaptateurs (cercle 1) peuvent casser si le site se
  refait. Prévoir de les maintenir, et un repli générique si l'adaptateur échoue.
- **Paiement / données bancaires** : ne **jamais** automatiser la saisie de données de paiement.
  S'arrêter avant l'étape de paiement et laisser l'utilisateur la faire lui-même.
- **Données personnelles** : si l'agent remplit un formulaire sur un site (remplissage), même
  vigilance que pour le scanner — confirmation, pas de données sensibles automatiques.
- **Cohérence avec l'adaptation** : la page de résultats reste adaptée au profil (Agent 7), pour
  une expérience unifiée avec le reste de l'app.

---

## 8. Verdict

Faisable, et cohérent avec ton architecture (Agents 5/6/7/8 existent déjà pour ça). Le réalisme
consiste à **séparer deux cercles** : actions complètes sur quelques sites bien connus
(adaptateurs fiables), et recherche best-effort ailleurs. Commencer par la recherche via URL sur
sites connus, puis monter vers les actions dans la page, avec **confirmation systématique avant
toute action qui engage** (panier, formulaire, jamais le paiement).
