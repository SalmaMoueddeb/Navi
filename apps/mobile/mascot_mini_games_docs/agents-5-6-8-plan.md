# Plan — Agents 5, 6, 8 qui travaillent ensemble (parcours recherche web)

Amélioration du parcours « recherche web » : renforcer **Agent 5** (sa réponse à l'utilisateur +
son affichage dans l'app mobile) et orchestrer **Agents 5 → 6 → 8** de façon fluide.

Deux décisions cadrantes (validées) :
1. **Agent 5 confirme d'abord** avec l'utilisateur avant de lancer 6 et 8.
2. **Affichage = chat + WebView en direct** : l'utilisateur voit la conversation ET l'onglet
   navigateur agir en temps réel.

Rappel des rôles (diagramme) :
- **Agent 5 — Besoin** : comprend l'intention, propose, vérifie la faisabilité, sinon message d'erreur.
- **Agent 6 — Recherche** : effectue la recherche web et analyse le site cible.
- **Agent 8 — Automatisation** : exécute la tâche si possible et si l'utilisateur le souhaite.

---

## 1. Le flux général (avec la porte de confirmation)

```
Utilisateur : "va sur mytek.tn et cherche un PC gamer"
        ↓
┌──────────────── AGENT 5 — Besoin ────────────────┐
│ 1. Comprend l'intention                           │
│ 2. Vérifie la faisabilité (site atteignable ?     │
│    action possible ?)                             │
│ 3. REFORMULE et PROPOSE un plan clair             │
│ 4. DEMANDE confirmation à l'utilisateur           │
└───────────────────────┬───────────────────────────┘
                        │
          ┌─────────────┴─────────────┐
     "oui, vas-y"                 "non / modifie"
          │                             │
          ▼                             ▼
┌──── AGENT 6 — Recherche ────┐   Agent 5 réajuste
│ ouvre le site dans WebView  │   (retour à l'étape 3)
│ effectue la recherche       │
│ analyse les résultats       │
└──────────┬──────────────────┘
           ▼
┌──── AGENT 8 — Automatisation ────┐
│ exécute l'action si demandée      │
│ (filtrer, cliquer, panier…)       │
│ CONFIRMATION avant action engageante │
└──────────┬────────────────────────┘
           ▼
   Chat : résumé de ce qui a été fait
   WebView : montre le résultat en direct
   → l'utilisateur continue ("filtre < 2000 dinars") → retour Agent 5
```

---

## 2. Améliorer Agent 5 — sa réponse à l'utilisateur

Agent 5 est le **point de contact**. Sa réponse doit être claire, rassurante, et donner le
contrôle. Améliorations :

### 2.1 Reformuler avant d'agir (la confirmation)
Au lieu de foncer, Agent 5 reformule ce qu'il a compris et propose un plan :
> « Vous voulez que je cherche un **PC gamer** sur **mytek.tn**. Je vais ouvrir le site et lancer
> la recherche. On y va ? »

Ça évite d'agir sur une mauvaise interprétation, et ça met l'utilisateur au contrôle.

### 2.2 Être force de proposition
Si la demande est vague, Agent 5 **propose** au lieu de bloquer :
> « Vous cherchez un PC gamer — avec un budget en tête, ou je vous montre d'abord les plus
> populaires ? »

Cohérent avec « force de proposition » du diagramme.

### 2.3 Gérer l'infaisable proprement
Si l'action n'est pas possible (site inaccessible, tâche impossible), un **message d'erreur
clair et utile**, pas un échec brut :
> « Je n'arrive pas à ouvrir mytek.tn pour le moment. Voulez-vous que je cherche des PC gamer sur
> un autre site, ou que je réessaie ? »

### 2.4 Adapter la réponse au profil
La réponse d'Agent 5 est **elle-même adaptée** (gros texte, TTS, langage simple) selon le profil
d'accessibilité — comme tout le reste de l'app.

---

## 3. Améliorer Agent 5 — son affichage dans l'app mobile

Affichage = **chat + WebView en direct**. Concrètement, l'écran combine :

### 3.1 Zone chat (haut ou bas)
- La conversation avec Agent 5.
- La demande de confirmation apparaît comme un **message avec 2 boutons clairs** :
  « Oui, vas-y » / « Non, je modifie » — plus facile qu'à taper, surtout pour ton public.

### 3.2 Zone WebView (le navigateur en direct)
- L'onglet où Agent 6/8 agit, **visible en temps réel** : l'utilisateur voit le site s'ouvrir, la
  recherche se taper, les résultats s'afficher.
- Un **indicateur d'activité** (« Agent en train de chercher… ») pour que l'utilisateur sache
  qu'une action est en cours.

### 3.3 Lien entre les deux
- Quand Agent 5/6/8 fait quelque chose dans le WebView, il **commente dans le chat** (« J'ai
  trouvé 12 PC gamer, voici les moins chers »).
- L'utilisateur peut à tout moment **reprendre la main** sur le WebView (toucher l'écran, faire
  défiler lui-même).

### 3.4 Résultats structurés (optionnel mais utile)
- En plus du WebView brut, Agent 6 peut extraire les résultats clés et les afficher en **cartes
  simples** dans le chat (nom, prix, image) — plus lisible que la page web brute, et adaptable au
  profil.

---

## 4. Comment les 3 agents se passent le relais (l'orchestration)

C'est le point technique central : les 3 agents doivent **partager un contexte commun** et se
passer le résultat de l'un à l'autre.

### 4.1 Un contexte partagé
Les 3 agents travaillent sur un même objet de contexte qui circule entre eux :
```json
{
  "userRequest": "chercher un PC gamer sur mytek.tn",
  "intent": { "action": "search", "target": "PC gamer", "site": "mytek.tn" },
  "confirmed": true,
  "pageState": { "...": "structure actuelle du WebView" },
  "results": [ ... ],
  "profile": { "...": "profil d'accessibilité pour adapter" }
}
```

### 4.2 Le passage de relais
- **Agent 5 → Agent 6** : une fois `confirmed: true`, Agent 5 passe l'`intent` structuré à
  Agent 6.
- **Agent 6 → Agent 8** : Agent 6 remplit `pageState` et `results`, puis Agent 8 décide s'il y a
  une action à exécuter.
- **Agent 8 → Agent 5** : après action, le résultat revient à Agent 5 qui **résume à
  l'utilisateur** et attend la suite.

### 4.3 La boucle
Chaque nouvelle instruction de l'utilisateur relance le cycle depuis Agent 5, mais **en gardant
le contexte** (le site est déjà ouvert, les résultats déjà là) — pas besoin de tout refaire.

### 4.4 Qui orchestre
Un **orchestrateur** (côté backend ou app) tient le contexte partagé, appelle les agents dans
l'ordre, gère la porte de confirmation, et renvoie les mises à jour à l'app (chat + WebView).

---

## 5. Ordre de construction conseillé

1. **v1 — Agent 5 seul, amélioré** : comprendre + reformuler + confirmer (boutons oui/non) +
   message d'erreur clair. Sans encore lancer 6/8 — juste la conversation.
2. **v2 — Agent 5 → Agent 6** : après confirmation, ouvrir le site + chercher, afficher le WebView
   en direct + résumer dans le chat.
3. **v3 — Résultats structurés** : Agent 6 extrait les résultats en cartes lisibles adaptées au
   profil.
4. **v4 — Agent 8** : ajouter les actions (filtrer, cliquer, panier) avec confirmation avant toute
   action engageante.
5. **v5 — La boucle fluide** : garder le contexte entre instructions pour enchaîner sans tout
   relancer.

Commencer par Agent 5 seul permet de solidifier la partie conversation/confirmation avant d'y
brancher l'automatisation.

---

## 6. Points de vigilance

- **La confirmation ne doit pas être lourde** : reformuler + 2 boutons, pas un interrogatoire. Si
  la demande est déjà claire et sans risque (une simple recherche), la confirmation peut être
  légère (« Je cherche ça, un instant… ») ; la garder stricte pour les **actions qui engagent**
  (panier, formulaire).
- **Toujours montrer le WebView agir** : jamais d'action invisible, c'est la base de la confiance.
- **Message d'erreur = proposition, pas cul-de-sac** : toujours offrir une alternative ou un
  réessai.
- **Contexte partagé propre** : bien définir ce que chaque agent lit/écrit dans le contexte, sinon
  ils se marchent dessus. Un seul orchestrateur qui tient la vérité.
- **Latence visible** : les 3 agents + le web prennent du temps ; toujours un indicateur d'activité
  pour que l'utilisateur ne croie pas que ça a planté.
- **Adaptation partout** : réponse d'Agent 5, cartes de résultats, page WebView — tout reste adapté
  au profil pour une expérience unifiée.
- **Actions engageantes = confirmation même à l'intérieur d'Agent 8** : ajouter au panier, remplir,
  jamais le paiement — cohérent avec le plan de l'agent navigateur.

---

## 7. Résumé

Le trio marche ainsi : **Agent 5 comprend et confirme** (avec reformulation + boutons oui/non,
réponse adaptée au profil) → **Agent 6 cherche** (WebView visible en direct + résultats en cartes)
→ **Agent 8 agit** (avec confirmation avant toute action engageante) → **Agent 5 résume** et attend
la suite. Un orchestrateur tient le contexte partagé pour que la boucle s'enchaîne sans tout
relancer. Construire Agent 5 seul d'abord, puis y brancher 6 et 8.
