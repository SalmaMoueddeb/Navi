# Plan — Auto-détection en arrière-plan (Extension web)

Plan de la détection passive côté **extension navigateur**, distinct de l'agent mobile. Contexte
important : une extension web n'a **pas** accès aux capteurs physiques (accéléromètre, gyroscope)
— uniquement aux événements DOM des pages où elle s'exécute. Les signaux ci-dessous sont donc un
sous-ensemble de ceux du mobile, choisis pour être réellement captables dans un navigateur.

---

## 0. Portée et limites techniques

- **Ce qui tourne** : les événements DOM (clics, taps, scroll, saisie, zoom) sur les pages où
  l'extension est active, **uniquement tant que l'onglet est au premier plan et visible**.
- **Ce qui ne tourne pas** : aucun capteur de mouvement du device (pas d'`accelerometer`,
  cf. documents précédents — une extension navigateur ne peut pas y accéder). Le `deviceTremorIndex`
  du mobile n'a donc **pas** d'équivalent ici.
- **Suspension** : dès que l'onglet passe en arrière-plan (`document.visibilityState !== 'visible'`),
  la capture doit s'arrêter — un signal absent ne doit jamais être interprété comme "rien détecté".
- **Injection** : les signaux sont captés par un content script injecté dans la page, qui remonte
  les événements agrégés au background script de l'extension via `postMessage` / messaging API.

---

## 1. Signaux moteurs (précision du pointeur)

### Signaux envoyés

| Signal | Ce qu'il mesure | Capté via |
|---|---|---|
| `misTapRate` | Clics/taps qui manquent leur cible (tombent à côté de l'élément visé) | position du clic vs. bounding box de l'élément le plus proche |
| `rapidRetapRate` | Répétitions rapides de clics au même endroit (< 300ms) | fréquence des clics rapprochés |
| `tapJitterP90Px` | Instabilité du pointeur pendant un clic/drag (90e percentile) | variance de position pendant l'appui |
| `hitOffsetP90Norm` | Décalage normalisé entre le point de clic et le centre de la cible | distance clic→centre / taille cible |

### Pourquoi ces signaux

Un taux élevé de clics manqués, de re-clics rapides, et un décalage systématique par rapport au
centre des cibles indiquent une difficulté de **précision de pointage** — que la cause soit
motrice, un écran trop petit, ou des cibles trop rapprochées. Ce sont des signaux fonctionnels
actionnables au niveau UI, indépendamment de la cause.

### Où ça aide

Sur toute page où l'utilisateur interagit avec des boutons, liens, ou champs — c'est le signal
le plus universel côté extension.

### Adaptation offerte

Agrandir les cibles cliquables (padding injecté), augmenter l'espacement entre éléments
interactifs proches, élargir les zones de clic au-delà du visuel.

### Backing recherche

- **Fitts, P. M. (1954)**, *The information capacity of the human motor system in controlling the
  amplitude of movement* — loi fondatrice reliant taille de cible et distance au temps/erreur de
  pointage. Justifie directement que l'agrandissement des cibles réduit le taux d'erreur.
- **mPower study — Bot, B. M. et al. (2016)** — a montré qu'un simple écran tactile, sans capteur
  externe, capture une variation de contrôle moteur significative à grande échelle. Soutient l'idée
  que des signaux d'interaction bruts (sans capteur dédié) portent une vraie information motrice.

---

## 2. Signaux visuels (recours au zoom)

### Signaux envoyés

| Signal | Ce qu'il mesure | Capté via |
|---|---|---|
| `zoomRate` | Fréquence des actions de zoom (pinch, Ctrl+/-) par minute | événements `wheel`+ctrlKey, `visualViewport` resize |
| `meanScaleTimeWeighted` | Niveau de zoom moyen pondéré par le temps passé à ce niveau | `visualViewport.scale` échantillonné |
| `sustainedZoomRatio` | Proportion du temps passé à un niveau de zoom > 1.0 | durée cumulée zoomée / durée totale |
| `tappedFontSizePxP10` | 10e percentile de la taille de police des éléments avec lesquels l'utilisateur interagit | `getComputedStyle` sur les cibles de clic |

### Pourquoi ces signaux

Un utilisateur qui zoome fréquemment, reste zoomé longtemps, ou interagit surtout avec du petit
texte signale un **besoin de texte plus grand** que les réglages par défaut ne satisfont pas. Le
zoom manuel est un signal comportemental direct : la personne compense elle-même un manque.

### Où ça aide

Pages à contenu textuel dense (articles, formulaires, documentation) — là où la lisibilité prime.

### Adaptation offerte

Augmenter la taille de police de base injectée, augmenter l'interligne et l'espacement des
paragraphes, proposer un mode lecture simplifiée.

### Backing recherche

- **Rello, L. & Baeza-Yates, R. (2016)**, *The Effect of Font Type on Screen Readability by People
  with Dyslexia* — étude eye-tracking (97 participants) montrant que type et taille de police
  changent mesurablement la vitesse de lecture et le comportement de fixation.
- **Rello, L. et al. (2013)** — les gains de vitesse de lecture liés à l'agrandissement plafonnent
  au-delà d'environ 18pt : justifie une adaptation graduée plutôt qu'un agrandissement maximal
  systématique.
- **Pelli, D. G. et al. (2007)** — la relation vitesse/taille de lecture tient largement chez tous
  les lecteurs, pas seulement dans un sous-groupe diagnostiqué : soutient le cadrage au niveau
  symptôme.

---

## 3. Signaux cognitifs / attention (difficulté de parcours)

### Signaux envoyés

| Signal | Ce qu'il mesure | Capté via |
|---|---|---|
| `scrollBacktrackRate` | Retours en arrière du scroll sur une même zone (relecture) | inversions de direction du scroll sur une zone donnée |
| `hesitationRate` | Pauses longues avant une action après affichage d'un contenu | délai entre affichage et première interaction |
| `timeToFirstInteractionMs` | Temps avant la première action sur une nouvelle page/écran | timestamp chargement → premier événement |
| `navChurnRate` | Usage répété du bouton retour / navigation en boucle sur un même flow | historique de navigation |

### Pourquoi ces signaux

Des relectures fréquentes, de longues hésitations, et une navigation en boucle traduisent une
**charge cognitive élevée** ou une interface confuse. Ces signaux capturent la difficulté de
compréhension/parcours, distincte de la précision motrice ou de la lisibilité pure.

### Où ça aide

Parcours multi-étapes (checkout, formulaires longs, tunnels de configuration) où la clarté
structurelle compte autant que la lisibilité.

### Adaptation offerte

Simplifier la mise en page (masquer les éléments non essentiels), découper les longs contenus,
mettre en avant les actions principales, réduire le nombre d'éléments visuels simultanés.

### Backing recherche

- **Sweller, J. (1988)**, *Cognitive Load During Problem Solving* — cadre fondateur de la charge
  cognitive : une présentation surchargée dégrade la performance de traitement. Justifie la
  simplification de l'interface comme réponse à des signaux de surcharge.
- **Shah, A. & Frith, U. (1983)** et **Happé, F. & Frith, U. (2006)** (déjà cités pour Pattern
  Detective) — le style de traitement visuel varie entre individus ; certains bénéficient de plus
  de densité, d'autres de moins. Soutient une adaptation *bidirectionnelle* (simplifier OU
  densifier selon le profil), pas seulement une simplification systématique.

---

## 4. Signal composite

| Signal | Ce qu'il mesure |
|---|---|
| `struggleScore` | Score global 0–1 combinant les comptes d'événements moteurs, visuels et cognitifs de la fenêtre |

Reprend la forme de formule déjà établie dans `NaviProfilingService` (basée sur les comptes
d'événements, normalisée 0–1), calculée sur la fenêtre courante. Sert de déclencheur de haut
niveau : une fenêtre au `struggleScore` élevé justifie de regarder les sous-scores par domaine
pour décider quelle adaptation appliquer.

---

## 5. Forme de la donnée envoyée

Comme pour le mobile : pas de flux brut à chaque événement. Un échantillon agrégé par fenêtre,
envoyé uniquement lorsqu'il diffère significativement du précédent (filtre local bon marché),
puis validé côté serveur contre l'état en base.

```json
{
  "type": "sample",
  "surface": "web_extension",
  "t": 1785320000000,
  "activeMs": 120000,
  "changed": true,
  "sensors": ["touch", "visualViewport"],
  "motor":    { "misTapRate": 1.5, "rapidRetapRate": 0.8, "tapJitterP90Px": 6.42, "hitOffsetP90Norm": 0.35, "score": 0.31 },
  "visual":   { "zoomRate": 2.1, "meanScaleTimeWeighted": 1.45, "sustainedZoomRatio": 0.32, "tappedFontSizePxP10": 14, "score": 0.41 },
  "cognitive":{ "scrollBacktrackRate": 3.2, "hesitationRate": 1.8, "timeToFirstInteractionMs": 3200, "navChurnRate": 0.5, "score": 0.29 },
  "struggleScore": 0.34
}
```

> Note : `sensors` liste explicitement ce qui a produit l'échantillon (`touch`, `visualViewport`
> — jamais `accelerometer` côté extension). Un domaine sans signal (ex. aucun zoom possible sur
> une page) doit être omis ou marqué absent, jamais rempli d'un faux zéro.

---

## 6. Architecture d'implémentation (résumé)

- **Content script** injecté dans les pages actives : capture les événements DOM, agrège sur une
  fenêtre glissante, calcule les sous-scores.
- **Background script** (service worker de l'extension) : reçoit les fenêtres agrégées, applique
  le filtre local "changé / pas changé", et POST vers le backend uniquement en cas de différence.
- **Gate de visibilité** : suspendre toute capture dès que l'onglet n'est plus visible.
- **Cohérence multi-surface** : le filtre local n'est qu'un premier tri ; la décision de persister
  fait autorité côté serveur, comparée à la dernière valeur en base (potentiellement mise à jour
  par l'app mobile entre-temps) — voir le document d'architecture DB.

---

## 7. Contraintes transverses

- Aucun champ ne référence une condition médicale nommée — niveau symptôme uniquement
  (`misTapRate`, jamais `possibleMotorImpairment`), cohérent avec tous les documents précédents.
- Consentement utilisateur explicite avant activation de la détection, avec possibilité de la
  désactiver et d'effacer l'historique.
- Filtrage local avant envoi réseau pour ne pas saturer le backend d'échantillons redondants.
