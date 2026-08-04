# 🧪 Plan de Tests - Fixes Vocaux

## 📋 Checklist de Tests

### ✅ Groupe 1: Wake Word & Intent Classifier

#### Test 1.1: Wake Word Basique
```
ACTION: Dire "Navi"
ATTENDU: ✅ Détecté, conversation démarre
STATUS: [ ]
```

#### Test 1.2: Wake Word Variations Phonétiques
```
ACTION: Dire "Navie"
ATTENDU: ✅ Détecté (fuzzy matching distance=1)
STATUS: [ ]

ACTION: Dire "Navy"  
ATTENDU: ✅ Détecté (fuzzy matching distance=1)
STATUS: [ ]

ACTION: Dire "Navier"
ATTENDU: ✅ Détecté (fuzzy matching distance=2)
STATUS: [ ]
```

#### Test 1.3: Wake Word Avec Préfixes
```
ACTION: Dire "Hey Navi"
ATTENDU: ✅ Détecté
STATUS: [ ]

ACTION: Dire "Salut Navi"
ATTENDU: ✅ Détecté
STATUS: [ ]

ACTION: Dire "Écoute Navi"
ATTENDU: ✅ Détecté
STATUS: [ ]
```

#### Test 1.4: Intent Direct "Connecter"
```
ACTION: Dire "Connecter" (sans "Hey Navi")
ATTENDU: ✅ Navigation vers écran auth
         ✅ Navi dit "Je vous emmène à la connexion"
STATUS: [ ]

ACTION: Dire "Inscription"
ATTENDU: ✅ Navigation vers écran auth en mode signup
         ✅ Navi dit "Je vous emmène à l'inscription"
STATUS: [ ]
```

#### Test 1.5: Intent Navigation
```
ACTION: Dire "Va sur boulanger.com"
ATTENDU: ✅ Navigation vers browser
         ✅ Ouverture de https://boulanger.com
         ✅ Navi dit "J'ouvre boulanger.com"
STATUS: [ ]
```

---

### ✅ Groupe 2: Login Vocal Complet

#### Test 2.1: Email Vocal
```
ÉTAPE 1: Démarrer voice guide
ACTION: Appuyer sur bouton "Faire à la voix"
ATTENDU: ✅ Navi demande l'email
STATUS: [ ]

ÉTAPE 2: Dicter email
ACTION: Dire "test arobase gmail point com"
ATTENDU: ✅ Email capturé comme "test@gmail.com"
         ✅ Navi lit lettre par lettre
STATUS: [ ]

ÉTAPE 3: Confirmer
ACTION: Dire "Oui"
ATTENDU: ✅ Email validé
STATUS: [ ]
```

#### Test 2.2: Mot de Passe Vocal - Dictée Directe ⭐ CRITIQUE
```
ÉTAPE 1: Navi demande password
ATTENDU: ✅ "Et votre mot de passe ? Dictez-le..."
STATUS: [ ]

ÉTAPE 2: Dicter password DIRECTEMENT
ACTION: Dire "soleil2024"
ATTENDU: ✅ Password capturé!
         ✅ Navi dit "Mot de passe de 10 caractères..."
         ✅ Navi NE LIT PAS le password
STATUS: [ ]

ÉTAPE 3: Confirmer
ACTION: Dire "Oui"
ATTENDU: ✅ Password validé
STATUS: [ ]

ÉTAPE 4: Connexion
ATTENDU: ✅ Tentative de connexion
         ✅ Si succès: "Bienvenue dans l'aventure"
STATUS: [ ]
```

#### Test 2.3: Mot de Passe - Option Clavier
```
ÉTAPE 1: Navi demande password
ACTION: Dire "taper"
ATTENDU: ✅ "D'accord, tapez votre mot de passe..."
         ✅ Clavier apparaît
STATUS: [ ]

ÉTAPE 2: Taper password
ACTION: Taper "monpassword123"
STATUS: [ ]

ÉTAPE 3: Signaler prêt
ACTION: Dire "Prêt"
ATTENDU: ✅ Password détecté
         ✅ "Mot de passe de 14 caractères..."
STATUS: [ ]
```

#### Test 2.4: Email avec Domaine Commun
```
ACTION: Dire "jean point dupont arobase hotmail point fr"
ATTENDU: ✅ Email capturé comme "jean.dupont@hotmail.fr"
STATUS: [ ]

ACTION: Dire "marie tiret claire arobase orange point fr"
ATTENDU: ✅ Email capturé comme "marie-claire@orange.fr"
STATUS: [ ]
```

---

### ✅ Groupe 3: Conversation Continue

#### Test 3.1: Multi-Tours Sans Réactivation
```
ÉTAPE 1: Wake
ACTION: Dire "Hey Navi"
ATTENDU: ✅ Conversation démarre
STATUS: [ ]

ÉTAPE 2: Navigation (sans "Hey Navi")
ACTION: Dire "Va sur fnac.com"
ATTENDU: ✅ Navigation fnac
         ✅ Conversation CONTINUE (pas d'arrêt)
STATUS: [ ]

ÉTAPE 3: Recherche (sans "Hey Navi")
ACTION: Dire "Cherche des laptops"
ATTENDU: ✅ Recherche lancée
         ✅ Conversation CONTINUE
STATUS: [ ]

ÉTAPE 4: Filtre (sans "Hey Navi")
ACTION: Dire "Moins de 800 euros"
ATTENDU: ✅ Filtre appliqué
         ✅ Conversation CONTINUE
STATUS: [ ]

ÉTAPE 5: Action (sans "Hey Navi")
ACTION: Dire "Ouvre le premier"
ATTENDU: ✅ Navigation vers produit
         ✅ Conversation CONTINUE
STATUS: [ ]

ÉTAPE 6: Arrêt
ACTION: Dire "Arrête"
ATTENDU: ✅ Conversation s'arrête
         ✅ "D'accord, je repasse en veille"
STATUS: [ ]
```

#### Test 3.2: Conversation Après Action Agent
```
ÉTAPE 1: Démarrer conversation
ACTION: "Hey Navi" → "Va sur boulanger"
ATTENDU: ✅ Navigation
STATUS: [ ]

ÉTAPE 2: Attendre fin navigation
ATTENDU: ✅ Agent termine
         ✅ Conversation reprend AUTO
STATUS: [ ]

ÉTAPE 3: Commande suivante (sans wake)
ACTION: Dire "Cherche des smartphones"
ATTENDU: ✅ Recherche démarre
         ✅ PAS besoin de "Hey Navi"!
STATUS: [ ]
```

---

### ✅ Groupe 4: Multi-Sites & Context

#### Test 4.1: Changement de Site
```
ÉTAPE 1: Site 1
ACTION: "Va sur fnac.com"
ATTENDU: ✅ Navigation fnac
STATUS: [ ]

ÉTAPE 2: Recherche site 1
ACTION: "Cherche des TVs"
ATTENDU: ✅ Résultats fnac
STATUS: [ ]

ÉTAPE 3: Filtre site 1
ACTION: "Moins de 500 euros"
ATTENDU: ✅ 5 produits filtrés (exemple)
STATUS: [ ]

ÉTAPE 4: Changement de site
ACTION: "Va sur darty.fr"
ATTENDU: ✅ Navigation darty
         ✅ Contexte fnac SAUVEGARDÉ
STATUS: [ ]

ÉTAPE 5: Recherche site 2
ACTION: "Cherche des TVs"
ATTENDU: ✅ Nouvelle recherche sur darty
         ✅ Pas de confusion avec fnac
STATUS: [ ]
```

#### Test 4.2: Retour Arrière
```
SUITE DU TEST 4.1...

ÉTAPE 6: Retour au site précédent
ACTION: "Retourne sur fnac" OU "Précédent"
ATTENDU: ✅ Navigation fnac
         ✅ Contexte restauré: 5 produits filtrés < 500€
STATUS: [ ]

ÉTAPE 7: Vérification contexte
ACTION: "Montre-moi le moins cher"
ATTENDU: ✅ Tri sur les 5 produits filtrés
         ✅ Pas de nouvelle recherche
STATUS: [ ]
```

#### Test 4.3: Historique de Sites
```
ÉTAPE 1: Visiter 3 sites
ACTION: "fnac" → "darty" → "boulanger"
STATUS: [ ]

ÉTAPE 2: Demander contexte
ACTION: Inspecter contextManager.contextHistory
ATTENDU: ✅ 2 sites dans l'historique (fnac, darty)
STATUS: [ ]

ÉTAPE 3: Retours multiples
ACTION: "Précédent" × 2
ATTENDU: ✅ Retour à fnac
STATUS: [ ]
```

---

### ✅ Groupe 5: Stop Phrases

#### Test 5.1: Stop Phrases Standards
```
ACTION: Dire "Arrête"
ATTENDU: ✅ Conversation s'arrête
STATUS: [ ]

ACTION: Dire "Stop"
ATTENDU: ✅ Conversation s'arrête
STATUS: [ ]

ACTION: Dire "C'est bon"
ATTENDU: ✅ Conversation s'arrête
STATUS: [ ]
```

#### Test 5.2: Stop Phrases Mal Reconnues
```
ACTION: Dire "Si tous" (mal reconnu de "c'est tout")
ATTENDU: ✅ Détecté comme stop phrase
         ✅ Conversation s'arrête
STATUS: [ ]
```

#### Test 5.3: Stop Phrases Polies
```
ACTION: Dire "Merci Navi"
ATTENDU: ✅ Conversation s'arrête
STATUS: [ ]

ACTION: Dire "Au revoir"
ATTENDU: ✅ Conversation s'arrête
STATUS: [ ]
```

---

### ✅ Groupe 6: Cas Limites

#### Test 6.1: Email Complexe
```
ACTION: Dire "jean tiret paul underscore dupont arobase gmail point com"
ATTENDU: ✅ Email: "jean-paul_dupont@gmail.com"
STATUS: [ ]
```

#### Test 6.2: Mot de Passe avec Espaces
```
ACTION: Dire "mon password est soleil 2024"
ATTENDU: ✅ Password: "mon password est soleil 2024"
         ✅ Tous les mots capturés
STATUS: [ ]
```

#### Test 6.3: Conversation Longue (Idle Exit)
```
ÉTAPE 1: Démarrer conversation
ACTION: "Hey Navi"
STATUS: [ ]

ÉTAPE 2: Ne rien dire × 2
ATTENDU: ✅ Après 2 tours vides
         ✅ "Je repasse en veille"
         ✅ Conversation s'arrête AUTO
STATUS: [ ]
```

#### Test 6.4: Intent Ambigu
```
ACTION: Dire "Connecte-toi à internet"
ATTENDU: ❓ Intent classification
         ✅ Pas de navigation auth (pas le bon intent)
STATUS: [ ]
```

---

## 📊 Rapport de Tests

### Résumé par Groupe

| Groupe | Tests | Passés | Échoués | Taux |
|--------|-------|--------|---------|------|
| 1. Wake Word | 5 | [ ] | [ ] | 0% |
| 2. Login Vocal | 4 | [ ] | [ ] | 0% |
| 3. Conversation | 2 | [ ] | [ ] | 0% |
| 4. Multi-Sites | 3 | [ ] | [ ] | 0% |
| 5. Stop Phrases | 3 | [ ] | [ ] | 0% |
| 6. Cas Limites | 4 | [ ] | [ ] | 0% |
| **TOTAL** | **21** | **0** | **0** | **0%** |

### Critères de Succès
- ✅ **Minimum acceptable**: 18/21 tests (85%)
- ✅ **Objectif**: 20/21 tests (95%)
- ✅ **Parfait**: 21/21 tests (100%)

---

## 🐛 Bugs Trouvés

### Bug #1
**Test**: ___________
**Description**: ___________
**Gravité**: [ ] Critique  [ ] Importante  [ ] Mineure
**Solution**: ___________
**Status**: [ ] Ouvert  [ ] En cours  [ ] Résolu

### Bug #2
**Test**: ___________
**Description**: ___________
**Gravité**: [ ] Critique  [ ] Importante  [ ] Mineure
**Solution**: ___________
**Status**: [ ] Ouvert  [ ] En cours  [ ] Résolu

---

## 📝 Notes de Test

### Environnement
- **Device**: ___________
- **OS**: ___________
- **Version Expo**: ___________
- **Date**: ___________
- **Testeur**: ___________

### Observations
_Notez ici toute observation intéressante..._

---

## ✅ Validation Finale

- [ ] Tous les tests critiques passent (Groupe 1, 2, 3)
- [ ] Aucun bug critique ouvert
- [ ] Performance acceptable (< 1s latence)
- [ ] Expérience utilisateur fluide
- [ ] Prêt pour déploiement

**Signature**: ___________
**Date**: ___________
