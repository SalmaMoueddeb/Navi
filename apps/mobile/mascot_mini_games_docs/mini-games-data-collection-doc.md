# Mini-Games — Documentation de collecte de données

Documentation technique des 4 mini-jeux d'onboarding comportemental, pour l'intégration avec
l'agent de profilage. Chaque section couvre : capteurs utilisés et méthode de calcul, ce qui est
mesuré, les adaptations recommandées, et le schéma de sortie envoyé à l'agent.

Convention commune de sortie (enveloppe) :

```json
{
  "gameId": "string",
  "gameName": "string",
  "timestamp": 1748432062345,
  "completed": true,
  "skipped": false,
  "duration": 14100,
  "data": { }
}
```

`data` est spécifique à chaque jeu — détaillé ci-dessous. `duration` en millisecondes.
`skipped: true` doit toujours accompagner `completed: false` et un `data` réduit ou vide
(pas de faux zéros qui pourraient fausser une moyenne glissante côté agent).

---

## 1. Follow the Path — `follow-path`

### Capteurs utilisés & calcul

| Capteur | Donnée brute | Calcul |
|---|---|---|
| **Pointer Events** (`pointermove`) | x, y, timestamp à chaque frame de drag | position convertie en coordonnées viewBox, comparée au point le plus proche du path de référence (`getPointAtLength` échantillonné sur 200 points) → `deviation` instantanée |
| **Vecteur de déplacement** (dérivé du pointer) | delta (x,y) entre deux échantillons consécutifs | angle de déplacement `atan2(dy,dx)` ; la différence d'angle entre deux frames consécutives = jitter instantané |
| *(optionnel, non encore branché)* **`pointer.pressure`** | pression de contact 0–1 | variance de pression sur la session, en complément du signal de trajectoire |
| *(optionnel)* **`DeviceMotionEvent`** | accélération/rotation du téléphone tenu en main | isole le tremblement du bras, indépendant du tracé au doigt |

### Ce que ça mesure

- **`dragPrecision`** : précision globale du tracé, dérivée de la déviation moyenne au path.
  `dragPrecision = clamp(1 - avgDeviation / maxToleratedDeviation, 0, 1)` — plus proche de 1 =
  tracé fidèle.
- **`correctionsCount`** : nombre de fois où le doigt est sorti de la bande "on track"
  (> seuil de déviation) puis y est revenu. Compté sur transition off→on, pas sur chaque
  frame hors piste.
- **`movementSmoothness`** : fluidité du geste, inverse de la variation angulaire moyenne entre
  frames consécutives. `smoothness = clamp(1 - avgAngleDelta * k, 0, 1)`.
- **`tremorDetected`** : drapeau booléen si le signal de déviation présente des oscillations
  haute fréquence de faible amplitude (changements de direction très rapprochés, sans dérive
  nette) — distinct d'une simple imprécision globale.
- **`deviationSamples`** : échantillon brut (10–15 valeurs) de la série de déviation, utile à
  l'agent pour visualiser la forme du signal plutôt que seulement sa moyenne.

### Adaptations recommandées

| Résultat observé | Adaptation |
|---|---|
| `dragPrecision` faible + `correctionsCount` élevé | Agrandir les cibles tactiles, espacer les boutons, éviter les gestes de précision fine (glisser-déposer fin, sliders étroits) |
| `tremorDetected: true` | Ajouter des zones de tolérance plus larges autour des éléments interactifs, désactiver les interactions à double-tap rapide |
| `movementSmoothness` élevé + précision correcte | Aucune adaptation motrice nécessaire — profil par défaut |

### Exemple de sortie

```json
{
  "gameId": "follow-path",
  "gameName": "Suis le chemin",
  "timestamp": 1748432062345,
  "completed": true,
  "skipped": false,
  "duration": 14100,
  "data": {
    "dragPrecision": 0.82,
    "tremorDetected": false,
    "correctionsCount": 7,
    "movementSmoothness": 0.71,
    "deviationSamples": [
      12.3, 8.1, 22.4, 5.9, 18.7,
      9.2, 14.5, 6.3, 11.8, 20.1,
      7.4, 15.6, 3.2, 9.7, 17.3
    ],
    "sensorType": "touch"
  }
}
```

---

## 2. Reading Challenge — `reading-challenge`

### Capteurs utilisés & calcul

| Capteur | Donnée brute | Calcul |
|---|---|---|
| **Timers logiciels** (`performance.now()`) | timestamp affichage phrase → timestamp "j'ai fini de lire" | `readTime` par round |
| **Timers logiciels** | timestamp affichage question → timestamp choix de réponse | `hesitation` par round |
| **Tap/click** sur les options | index choisi vs `correct` | `correct` (bool) par round |
| *(optionnel, non branché)* **Caméra + eye-tracking** (WebGazer.js) | fixations, régressions | signal plus fin que le temps de lecture seul |

### Ce que ça mesure

- **`avgReadTime`** : moyenne de `readTime` sur les rounds, normalisée par la longueur de la
  phrase pour comparer des phrases de complexité différente :
  `readingSpeedProxy = wordCount / readTime * 60` (mots/minute approximatif).
- **`avgHesitation`** : moyenne du temps entre affichage de la question et sélection d'une
  réponse.
- **`accuracy`** : pourcentage de bonnes réponses sur l'ensemble des rounds.
- **`readingComfortScore`** : synthèse pondérée,
  `score = 0.5*normalize(accuracy) + 0.3*(1 - normalize(hesitation)) + 0.2*(1 - normalize(readTimeDeviation))`,
  où `readTimeDeviation` compare le temps de lecture observé à un temps de référence attendu
  pour une phrase de cette longueur.

### Adaptations recommandées

| Résultat observé | Adaptation |
|---|---|
| `accuracy` faible ou `avgHesitation` élevée | Texte plus grand, interlignage augmenté, police à empattement réduit (dyslexie-friendly), mode lecture simplifiée |
| `avgReadTime` très supérieur à la référence attendue, `accuracy` correcte | Pas de simplification du contenu nécessaire, mais proposer un mode "lecture sans pression de temps" |
| Scores confortables sur tous les indicateurs | Paramètres de lecture par défaut |

### Exemple de sortie

```json
{
  "gameId": "reading-challenge",
  "gameName": "Défi de lecture",
  "timestamp": 1748432078210,
  "completed": true,
  "skipped": false,
  "duration": 26400,
  "data": {
    "readingComfortScore": 0.68,
    "avgReadTime": 6.4,
    "avgHesitation": 2.9,
    "accuracy": 0.67,
    "roundsCompleted": 3,
    "perRoundSamples": [
      { "readTime": 4.1, "hesitation": 1.8, "correct": true, "wordCount": 10 },
      { "readTime": 7.3, "hesitation": 2.4, "correct": true, "wordCount": 20 },
      { "readTime": 7.8, "hesitation": 4.5, "correct": false, "wordCount": 30 }
    ],
    "sensorType": "timer+tap"
  }
}
```

---

## 3. Pattern Detective (EFT) — `pattern-detective`

### Capteurs utilisés & calcul

| Capteur | Donnée brute | Calcul |
|---|---|---|
| **Tap coordinates + timestamp** (`click` sur le SVG) | x, y du tap, timestamp | test `pointInPolygon` + distance au bord le plus proche vs `targetVerts` → trouvé / raté |
| **Timers logiciels** | timestamp début round → timestamp tap correct (ou timeout) | `findTime` par round |
| **Comparaison aux `decoyVerts`** | tap dans la zone du leurre | `decoyHit` (bool) par tentative ratée |
| *(optionnel, non branché)* **Eye-tracking** | scan path avant le tap final | mesure la stratégie de recherche visuelle, pas seulement le résultat |

### Ce que ça mesure

- **`avgTimeToFind`** : moyenne de `findTime` sur les rounds réussis uniquement (les timeouts
  sont exclus du calcul de moyenne mais comptés séparément).
- **`missesCount`** / **`decoyHitCount`** : ratés totaux, et sous-ensemble de ratés qui ont
  touché un leurre plausible (signal de discrimination visuelle fine, différent d'un tap
  aléatoire).
- **`foundRatio`** : `roundsFound / totalRounds` — proportion de formes réellement retrouvées
  avant le timeout.
- **`detailProcessingAffinity`** : score cadré positivement (pas un déficit),
  `score = 0.6*normalize(1/avgTimeToFind) + 0.4*foundRatio`, avec pénalité légère si
  `decoyHitCount` élevé (indique confusion plutôt que juste lenteur).

### Adaptations recommandées

| Résultat observé | Adaptation |
|---|---|
| `detailProcessingAffinity` élevé (rapide + précis, même avec leurres) | Interfaces plus denses, plus de détails visuels affichés simultanément — ne pas simplifier par défaut |
| `foundRatio` faible ou timeouts fréquents | Interface épurée, moins d'éléments visuels simultanés, plus d'espacement |
| `decoyHitCount` élevé | Réduire la similarité visuelle entre éléments d'action proches dans l'UI réelle (éviter boutons visuellement proches avec fonctions différentes) |

### Exemple de sortie

```json
{
  "gameId": "pattern-detective",
  "gameName": "Détective de motifs",
  "timestamp": 1748432101120,
  "completed": true,
  "skipped": false,
  "duration": 41200,
  "data": {
    "detailProcessingAffinity": 0.76,
    "avgTimeToFind": 4.8,
    "foundRatio": 0.75,
    "missesCount": 6,
    "decoyHitCount": 2,
    "roundsCompleted": 4,
    "perRoundSamples": [
      { "shape": "triangle", "findTime": 3.1, "misses": 1, "found": true },
      { "shape": "parallelogram", "findTime": 5.4, "misses": 2, "found": true, "decoyHit": true },
      { "shape": "star", "findTime": 6.0, "misses": 3, "found": true },
      { "shape": "pentagon", "findTime": 14, "misses": 0, "found": false }
    ],
    "sensorType": "tap"
  }
}
```

---

## 4. Tilt Labyrinth — `tilt-labyrinth`

### Capteurs utilisés & calcul

| Capteur | Donnée brute | Calcul |
|---|---|---|
| **`DeviceOrientationEvent.gamma`** (inclinaison gauche/droite) | angle -90° à 90° | `velocity += (gamma / 90) * k` par frame — fusion accéléromètre + gyroscope via l'API d'orientation, pas l'accéléromètre brut seul |
| *(fallback desktop)* **`mousemove`** ou flèches clavier | position x du curseur ou keydown | même modèle de vélocité, sans capteur physique |
| **Position de la balle par frame** (dérivée) | `ballX` vs `centerX(currentDistance)` | `offPath = abs(ballX - target) > halfWidth` → accumulation `onPathFrames / totalFrames` |
| **Vélocité par frame** (dérivée) | `velocity` à chaque frame | variance sur la session = `velocityVariance` |

### Ce que ça mesure

- **`onPathRatio`** : proportion de frames où la balle est restée dans le corridor —
  `onPathFrames / totalFrames`, déjà calculé dans le mockup.
- **`correctionFrequency`** : nombre de transitions off-path → on-path par seconde de jeu,
  normalisé par `duration` (comparable entre sessions de longueurs différentes).
- **`reactionLatency`** : délai moyen entre le moment où la balle sort du corridor et le moment
  où la vélocité change de signe pour corriger — capture le temps de réaction à un signal
  visuel/proprioceptif, pas seulement la précision finale.
- **`velocityVariance`** : variance de `velocity` sur toute la session — un signal élevé indique
  une gestion saccadée du tilt plutôt qu'un contrôle fluide.
- **`performanceDriftOverTime`** : différence entre `onPathRatio` calculé sur la première moitié
  de la session et la seconde moitié.
  `drift = onPathRatio(secondHalf) - onPathRatio(firstHalf)`.
- **`fatigueFlag`** : `true` si `performanceDriftOverTime < -0.15` (dégradation nette de la
  performance en fin de session) — signal de fatigue plutôt que de profil moteur stable, à ne
  pas confondre l'un avec l'autre côté agent.

### Adaptations recommandées

| Résultat observé | Adaptation |
|---|---|
| `onPathRatio` faible + `velocityVariance` élevée | Réduire la sensibilité du tilt, ou proposer un mode d'entrée alternatif (boutons gauche/droite plutôt que tilt) |
| `reactionLatency` élevée | Élargir les corridors/marges d'erreur dans toute interaction basée sur un mouvement continu du device |
| `fatigueFlag: true` | Ne pas ajuster le profil moteur permanent sur cette seule session — signaler à l'agent comme variation transitoire, redemander une mesure à une autre session |
| Tous les indicateurs bons | Interactions basées sur le mouvement du device (tilt, drag continu) activées sans restriction |

### Exemple de sortie

```json
{
  "gameId": "tilt-labyrinth",
  "gameName": "Labyrinthe à bascule",
  "timestamp": 1748432093345,
  "completed": true,
  "skipped": false,
  "duration": 15000,
  "data": {
    "onPathRatio": 0.74,
    "correctionFrequency": 1.2,
    "reactionLatency": 0.42,
    "velocityVariance": 0.18,
    "performanceDriftOverTime": 0.08,
    "fatigueFlag": false,
    "inputMode": "tilt",
    "sensorType": "deviceorientation"
  }
}
```

> Note : `sensorType: "deviceorientation"` est plus précis que `"accelerometer"` — l'API
> `DeviceOrientationEvent` fusionne typiquement accéléromètre et gyroscope selon l'OS. Si
> l'agent a besoin de distinguer la source physique exacte, utiliser `DeviceMotionEvent`
> directement (`accelerationIncludingGravity`, `rotationRate`) plutôt que l'orientation déjà
> fusionnée.

---

## Notes générales pour l'agent de profilage

- **`skipped: true`** doit toujours produire un `data` vide ou minimal — ne jamais remplir de
  valeurs par défaut qui ressembleraient à une vraie mesure (ex : ne pas mettre
  `dragPrecision: 0.5` par défaut, l'agent pourrait l'interpréter comme un signal réel).
- **Fenêtre glissante côté agent** : une session isolée ne doit pas déclencher une adaptation
  permanente. Conserver un historique (ex: 5–10 dernières sessions par jeu) et ne committer un
  changement de profil que si la tendance est stable dans le temps.
- **Distinguer fatigue vs profil stable** : `fatigueFlag` (Tilt Labyrinth) ou une hésitation
  élevée en fin de Reading Challenge ne doivent pas être traités comme un signal de profil
  permanent — à pondérer différemment d'un signal stable sur plusieurs sessions.
- **Champs au niveau symptôme uniquement** : aucun des champs `data` ne doit référencer une
  condition médicale nommée, cohérent avec le framing déjà établi dans le rationale des
  mini-jeux (`dragPrecision`, pas `possibleTremorDisorder`).
- **`sensorType`** est présent dans chaque payload pour que l'agent sache si le signal vient
  d'un capteur physique (device motion/orientation) ou d'une interaction logicielle pure
  (tap/timer) — utile pour pondérer la fiabilité du signal selon le device et les permissions
  accordées.
