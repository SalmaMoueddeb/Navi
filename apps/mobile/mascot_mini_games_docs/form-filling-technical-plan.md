# Plan technique — Remplissage assisté (Vision LLM + OCR Mistral)

Pipeline de remplissage de formulaires combinant un **Vision LLM** (compréhension des champs) et
**Mistral OCR** (coordonnées précises), avec passe de vérification finale. Approche hybride
choisie pour la précision.

---

## 1. Pourquoi combiner les deux (le principe)

| Outil | Ce qu'il fait bien | Ce qu'il fait mal |
|---|---|---|
| **Vision LLM** (GPT-4.1V / Claude Vision / Gemini / Qwen2.5-VL) | Comprendre : « ceci est un champ Nom, type texte, obligatoire » ; gérer PDF et photo pareil | Donner des **coordonnées pixel exactes** (souvent décalées de 20-40px) |
| **Mistral OCR** | Donner des **bounding boxes précises** du texte détecté (libellés) | Comprendre le *sens* d'un champ, son type, ce qu'il attend |

**L'idée** : le Vision LLM dit *quoi* remplir et *à côté de quel libellé* ; l'OCR dit *où
exactement* est ce libellé. On croise les deux pour obtenir une position fiable.

---

## 2. Le pipeline complet

```
1. CAPTURE          Photo du formulaire ou import PDF
        ↓
2a. VISION LLM      Détecte les champs : libellé, type, obligatoire/optionnel,
                    position APPROXIMATIVE, libellé voisin
2b. OCR MISTRAL     Détecte tout le texte avec coordonnées PRÉCISES (bounding boxes)
        ↓
3. FUSION           Pour chaque champ (Vision), retrouver son libellé dans l'OCR
                    → position précise du libellé → en déduire où écrire
        ↓
4. ASSISTANT GUIDE  Une question par champ, adaptée au profil, en langage simple
        ↓
5. MATCHING (LLM)   Chaque réponse est associée au bon champ détecté
        ↓
6. RENDU            Le texte est écrit sur l'image/PDF aux coordonnées calculées
        ↓
7. VÉRIF VISION     Le Vision LLM relit le rendu : « chaque réponse est-elle bien
                    placée et lisible ? » → corrige si besoin (max 1-2 passes)
        ↓
8. APERÇU UTILISATEUR  L'utilisateur voit, ajuste si besoin, valide
        ↓
9. EXPORT PDF       PDF imprimable final
```

---

## 3. Étape par étape

### Étape 1 — Capture / import
- Photo (via le scanner existant) ou import PDF.
- On envoie la **même image** aux deux analyses (2a et 2b) en parallèle.

### Étape 2a — Vision LLM : compréhension des champs
- Prompt au Vision LLM : renvoyer, pour chaque champ à remplir, un objet structuré (JSON) :
  ```json
  {
    "field_id": "f1",
    "label": "Nom de famille",
    "type": "text",              // text | date | checkbox | signature | number
    "required": true,
    "approx_bbox": [x, y, w, h], // position approximative (indicative)
    "nearby_label_text": "Nom :" // le texte exact du libellé, pour le retrouver dans l'OCR
  }
  ```
- Le `nearby_label_text` est la **clé de la fusion** : c'est ce qu'on va chercher dans l'OCR pour
  obtenir la vraie position.

### Étape 2b — Mistral OCR : coordonnées précises
- OCR de toute la page → liste de blocs de texte avec leurs **bounding boxes précises**.
- On obtient la position exacte de chaque libellé (« Nom : », « Date : »…).

### Étape 3 — Fusion (le cœur de la précision)
- Pour chaque champ détecté par le Vision LLM, retrouver son `nearby_label_text` dans les blocs
  OCR (correspondance de texte).
- Une fois le libellé localisé **précisément** par l'OCR, en déduire la zone où écrire :
  généralement juste à droite du libellé, ou sur la ligne/le blanc qui suit.
- Résultat : une position fiable pour chaque réponse, bien meilleure que les coordonnées brutes
  du Vision LLM seul.
- **Cas de secours** : si le libellé n'est pas retrouvé dans l'OCR (texte manuscrit, libellé
  implicite), retomber sur la position approximative du Vision LLM, et **marquer ce champ comme
  "à vérifier"** pour l'aperçu utilisateur.

### Étape 4 — Assistant guidé (valeur pour l'utilisateur)
- Une question par champ, dans l'ordre, adaptée au profil (gros texte, TTS, langage simple).
- Reformuler les libellés administratifs (« nom patronymique » → « votre nom de famille »).
- L'utilisateur peut demander une explication d'un champ.

### Étape 5 — Matching réponse → champ (LLM)
- Si l'utilisateur répond de façon structurée (une question = une réponse), le matching est
  direct.
- S'il répond en langage naturel libre (« je m'appelle Salma Ben Ali, née le 3 mars 1998 »), un
  LLM répartit les infos dans les bons champs (`nom = Ben Ali`, `prénom = Salma`,
  `date = 1998-03-03`).

### Étape 6 — Rendu
- Un service de rendu écrit chaque réponse sur l'image/PDF à la position calculée en étape 3.
- Adapter la taille de police à la hauteur du champ, éviter le débordement (tronquer / réduire si
  trop long, et signaler).

### Étape 7 — Vérification Vision (l'auto-correction)
- Renvoyer le document **rendu** au Vision LLM : « Pour chaque champ, la réponse est-elle bien
  positionnée (dans la zone, pas sur une ligne, pas débordante) et lisible ? »
- Le modèle renvoie, par champ : OK / à corriger + direction suggérée.
- Corriger les positions signalées et re-rendre. **Plafonner à 1-2 passes** : au-delà, ne pas
  boucler indéfiniment — passer la main à l'aperçu utilisateur.
- Attention : cette passe ajoute latence + coût (un appel modèle par vérification) → la réserver à
  une vraie vérification, pas la répéter en boucle.

### Étape 8 — Aperçu utilisateur (filet de sécurité, obligatoire)
- Malgré la vérification Vision, **toujours** montrer le résultat à l'utilisateur avant export.
- Permettre de déplacer/corriger une réponse mal placée (surtout les champs marqués "à vérifier"
  en étape 3).
- Sur un document officiel, la validation humaine finale est non négociable.

### Étape 9 — Export PDF
- Générer le PDF imprimable final à partir du document validé.
- Laisser les signatures en blanc (voir vigilance).

---

## 4. Architecture des services

```
[App mobile]
     │  envoie l'image
     ▼
[Backend / orchestrateur]
     ├──▶ Vision LLM        (2a : compréhension des champs)      ─┐
     ├──▶ Mistral OCR       (2b : coordonnées précises)          ─┤ en parallèle
     │                                                            │
     ◀── fusion (3) ────────────────────────────────────────────┘
     │
     │  (dialogue guidé 4-5 avec l'app)
     ▼
[Service de rendu]          (6 : écrit le texte sur le doc)
     │
     ▼
[Vision LLM vérif]          (7 : relecture, max 1-2 passes)
     │
     ▼
[App : aperçu + validation] (8)
     │
     ▼
[Export PDF]                (9)
```

Chaque bloc fait une seule chose → testable indépendamment, et remplaçable (ex. changer de Vision
LLM sans toucher au rendu).

---

## 5. Ordre de construction conseillé

1. **v1 — Détection + fusion + aperçu**, remplissage manuel simple, sans vérification Vision.
   Valide que la fusion Vision+OCR donne des positions correctes. C'est la brique fondamentale.
2. **v2 — Assistant guidé + matching** : la conversation qui remplit les champs.
3. **v3 — Vérification Vision** : ajouter la passe d'auto-correction pour réduire les corrections
   manuelles.
4. **v4 — Matching langage naturel libre** (répartir une phrase dans plusieurs champs).

Construire la fusion en premier : c'est elle qui conditionne la qualité de tout le reste.

---

## 6. Points de vigilance

- **Coordonnées Vision LLM peu fiables seules** : c'est la raison même de la fusion avec l'OCR.
  Ne jamais rendre directement sur les bbox brutes du Vision LLM sans les affiner par l'OCR.
- **Champ non retrouvé dans l'OCR** : prévoir le cas de secours (position approximative +
  marquage "à vérifier"), ne pas planter.
- **Plafonner la boucle de vérification** (1-2 passes) : sinon latence, coût, et risque de boucle
  infinie.
- **Aperçu utilisateur toujours obligatoire** : la vérification Vision réduit les erreurs mais ne
  les élimine pas ; l'humain valide le document officiel.
- **Signatures** : jamais générées automatiquement. Laisser l'espace vide clairement indiqué.
- **L'assistant n'invente jamais une réponse** : il ne place que ce que l'utilisateur a dit.
- **Données sensibles** : formulaire = données personnelles. Traitement en session sans
  sauvegarde au début ; si sauvegarde un jour, chiffrement + suppression, table dédiée.
- **Coût / latence** : ce pipeline appelle plusieurs modèles (Vision ×1-3, OCR ×1, matching ×1).
  Mesurer le coût par document et la latence perçue ; paralléliser 2a/2b, mettre en cache ce qui
  peut l'être.
- **Langue** : tester la détection et l'ordre de lecture sur les langues visées (français, arabe)
  — l'arabe (droite→gauche) peut affecter le placement « à droite du libellé ».

---

## 7. Résumé

L'approche hybride est la bonne : **Vision LLM pour comprendre, OCR Mistral pour localiser**, fusion
des deux pour des positions fiables, vérification Vision pour l'auto-correction, aperçu utilisateur
comme filet final. Commencer par la fusion (v1) car c'est elle qui détermine la qualité de tout le
pipeline.
