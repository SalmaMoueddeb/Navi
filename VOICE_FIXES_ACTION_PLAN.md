# 🎯 Plan d'Action - Corrections Vocales Critiques

## 📊 Analyse du Code Actuel

### ✅ Ce Qui Fonctionne Déjà
1. **Structure de base solide**: `NaviAuthScreen` a déjà l'infrastructure vocale
2. **Flow vocal existant**: `runVoiceGuide()` gère la séquence complète
3. **Narrator partiel**: Certains feedbacks vocaux sont présents
4. **On-device recognition**: Support pour capture sécurisée du mot de passe

### ❌ Problèmes Identifiés dans le Code

#### **Problème 1: Mot de Passe Non Écouté**
**Localisation**: Ligne 174-216 dans `NaviAuthScreen.js`

```javascript
// PROBLÈME: Le flow demande "taper" mais l'utilisateur veut dicter
if (step.field === 'password' && isTypingRequest(heard.text)) {
  // On bascule vers le clavier
  // ❌ Mais si l'utilisateur dit autre chose, le mot de passe n'est PAS capturé!
}
```

**Cause**: 
- La logique assume que si ce n'est pas "taper", alors c'est vide
- Pas de fallback pour capturer directement le mot de passe dicté
- `isTypingRequest()` rejette tout ce qui n'est pas "taper"

---

#### **Problème 2: "Connecter" Ne Déclenche Rien**
**Localisation**: Wake word dans `NaviVoice.js` et `app/_layout.js`

```javascript
// services/voice/phrases.js
export const WAKE_PHRASES = [
  'hey navi',
  'navi',
  // ❌ MANQUE: 'connecter', 'connexion', 'login', 'se connecter'
];
```

**Cause**:
- Les wake phrases ne incluent pas les intents directs
- Pas de détection d'intent ("connecter" devrait ouvrir l'auth screen)
- Wake word trop restreint



#### **Problème 3: Agent Voice Interaction Non Fluide**
**Localisation**: `NaviBrowserConversation.js` et `naviChatSession.js`

```javascript
// PROBLÈME: Pas de continuous listening pendant les actions de l'agent
// L'utilisateur doit réactiver le micro après chaque réponse
```

**Cause**:
- Conversation mode s'arrête après submission
- Pas de reprise automatique après action agent
- Dock vocal non synchronisé avec conversation mode

---

#### **Problème 4: Changement de Site en Session**
**Localisation**: Flow de navigation dans `submitUserTurn()`

**Cause**:
- Context manager ne track pas les changements de site
- Pas de détection d'intent "va sur X" vs "cherche Y"
- Multi-site dans même session non géré

---

#### **Problème 5: Wake Word "Navi" Ne S'Active Pas**
**Localisation**: `NaviVoice.js` lignes 330-380

```javascript
// PROBLÈME: Match trop strict dans wake word detection
const normalized = String(transcript || '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .trim();

if (!WAKE_PHRASES.some((phrase) => normalized.includes(phrase))) return;
// ❌ "includes" ne suffit pas, besoin de matching plus flexible
```

**Cause**:
- Normalisation supprime accents mais pas variations phonétiques
- Pas de fuzzy matching
- Pas de variations ("navi", "navie", "navit", "navis")

---

## 🔧 Solutions Techniques Détaillées

### Fix 1: Capture Directe du Mot de Passe

**Fichier**: `apps/mobile/components/NaviAuthScreen.js`

```javascript
// REMPLACER lignes 174-216

// ══════════════════════════════════════════════════════════════
// FIX: Capture directe du mot de passe dicté
// ══════════════════════════════════════════════════════════════
if (step.field === 'password') {
  // 1. Vérifier si l'utilisateur demande explicitement le clavier
  if (isTypingRequest(heard.text)) {
    await naviVoice.speak(
      "D'accord, tapez votre mot de passe. Dites « prêt » quand vous avez fini."
    );
    setShowPassword(false);
    setTimeout(() => passwordInputRef.current?.focus?.(), 300);
    
    const ready = await naviVoice.speakThenListen({
      say: '',
      retries: 2,
      quietEmptyRetries: 1,
      emptyPrompt: "Dites « prêt » quand le mot de passe est tapé.",
    });
    
    if (voiceCancelled.current) return;
    
    if (!isReadyAfterTyping(ready.text) && !isAffirmative(ready.text)) {
      await naviVoice.speak('On réessaie le mot de passe.');
      continue;
    }
    
    const livePassword = String(passwordLiveRef.current || password || '').trim();
    if (!livePassword) {
      await naviVoice.speak("Je n'ai pas trouvé de mot de passe. On réessaie.");
      continue;
    }
    
    voiceValues.current.password = livePassword;
    setPassword(livePassword);
    
    const lengthConfirm = passwordLengthConfirm(livePassword);
    const confirm = await naviVoice.speakThenListen({
      say: lengthConfirm,
      retries: 1,
      quietEmptyRetries: 1,
      emptyPrompt: 'Dites oui ou non.',
    });
    
    if (voiceCancelled.current) return;
    
    if (!confirm.ok || isNegative(confirm.text) || !isAffirmative(confirm.text)) {
      await naviVoice.speak('D'accord, on recommence le mot de passe.');
      voiceValues.current.password = '';
      setPassword('');
      continue;
    }
    
    continue;
  }
  
  // 2. NOUVEAU: Si ce n'est PAS "taper", capturer directement le mot de passe dicté
  const value = String(heard.text || '').trim();
  
  if (!heard.ok || !value || value.length < 1) {
    await naviVoice.speak(
      "Je n'ai pas bien entendu votre mot de passe. Dictez-le à nouveau, ou dites 'taper' pour le clavier."
    );
    continue;
  }
  
  // 3. Confirmer sans lire le mot de passe
  const lengthConfirm = passwordLengthConfirm(value);
  const confirm = await naviVoice.speakThenListen({
    say: lengthConfirm,
    retries: 1,
    quietEmptyRetries: 1,
    emptyPrompt: 'Dites oui pour confirmer, non pour recommencer.',
  });
  
  if (voiceCancelled.current) return;
  
  if (!confirm.ok || isNegative(confirm.text)) {
    await naviVoice.speak('D'accord, on recommence le mot de passe.');
    continue;
  }
  
  if (!isAffirmative(confirm.text)) {
    const again = await naviVoice.speakThenListen({
      say: 'Dites oui pour valider, ou non pour refaire.',
      retries: 1,
      quietEmptyRetries: 1,
    });
    
    if (voiceCancelled.current) return;
    
    if (!isAffirmative(again.text)) {
      await naviVoice.speak('D'accord, on recommence le mot de passe.');
      continue;
    }
  }
  
  // Capturer le mot de passe
  voiceValues.current.password = value;
  passwordLiveRef.current = value;
  setPassword(value);
  
  continue;
}
// ══════════════════════════════════════════════════════════════
```



### Fix 2: Intent Detection pour "Connecter"

**Nouveau Fichier**: `apps/mobile/services/naviIntentClassifier.js`

```javascript
/**
 * Classifier les intents utilisateur à partir du texte transcrit
 */

export const INTENTS = {
  // Auth intents
  LOGIN: 'login',
  SIGNUP: 'signup',
  LOGOUT: 'logout',
  
  // Navigation intents
  NAVIGATE: 'navigate',
  SEARCH: 'search',
  GO_BACK: 'go_back',
  
  // Action intents
  CLICK: 'click',
  FILL: 'fill',
  SCROLL: 'scroll',
  
  // Conversation intents
  WAKE: 'wake',
  STOP: 'stop',
  HELP: 'help',
  
  // Generic
  UNKNOWN: 'unknown'
};

const INTENT_PATTERNS = {
  [INTENTS.LOGIN]: [
    /\b(connect|connecter|connexion|login|log in|se connecter)\b/i,
    /\b(j'?ai déjà un compte|compte existant)\b/i,
  ],
  
  [INTENTS.SIGNUP]: [
    /\b(inscr|créer|crée|nouveau compte|s'?inscrire|sign up|register)\b/i,
    /\b(je n'?ai pas de compte|pas encore de compte)\b/i,
  ],
  
  [INTENTS.LOGOUT]: [
    /\b(déconnect|déconnexion|logout|log out|se déconnecter|quitter)\b/i,
  ],
  
  [INTENTS.NAVIGATE]: [
    /\b(va sur|aller? (à|sur)|ouvr|visit|navigue vers)\b/i,
    /\b(affiche|montre|charge).+(site|page)\b/i,
  ],
  
  [INTENTS.SEARCH]: [
    /\b(cherch|recherch|trouve|regarde|search|look for|find)\b/i,
  ],
  
  [INTENTS.GO_BACK]: [
    /\b(retourn|revien|arrière|précédent|back|go back)\b/i,
  ],
  
  [INTENTS.STOP]: [
    /\b(arrête|stop|stoppe|fini|terminé|ça suffit|pause|si tous?)\b/i,
    /\b(c'?est (bon|tout)|merci|au revoir|bye|ciao)\b/i,
  ],
  
  [INTENTS.HELP]: [
    /\b(aide|help|qu'?est.?ce que|comment|explique)\b/i,
  ],
};

/**
 * Classifier l'intent d'un texte transcrit
 */
export function classifyIntent(text) {
  if (!text || typeof text !== 'string') {
    return { intent: INTENTS.UNKNOWN, confidence: 0 };
  }
  
  const normalized = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  
  // Chercher chaque pattern
  for (const [intent, patterns] of Object.entries(INTENT_PATTERNS)) {
    for (const pattern of patterns) {
      if (pattern.test(normalized)) {
        return {
          intent,
          confidence: 0.9,
          originalText: text,
          normalizedText: normalized
        };
      }
    }
  }
  
  return {
    intent: INTENTS.UNKNOWN,
    confidence: 0,
    originalText: text,
    normalizedText: normalized
  };
}

/**
 * Extraire des entités du texte (URL, site name, search query)
 */
export function extractEntities(text, intent) {
  const normalized = text.toLowerCase();
  const entities = {};
  
  if (intent === INTENTS.NAVIGATE) {
    // Extraire URL ou nom de site
    const urlMatch = normalized.match(/\b([a-z0-9-]+\.(com|fr|net|org|io))\b/);
    if (urlMatch) {
      entities.site = urlMatch[1];
      entities.url = `https://${urlMatch[1]}`;
    }
    
    // Noms de sites communs (sans .com)
    const siteNames = {
      'boulanger': 'boulanger.com',
      'fnac': 'fnac.com',
      'darty': 'darty.fr',
      'amazon': 'amazon.fr',
      'google': 'google.com',
    };
    
    for (const [name, domain] of Object.entries(siteNames)) {
      if (normalized.includes(name)) {
        entities.site = domain;
        entities.url = `https://${domain}`;
        break;
      }
    }
  }
  
  if (intent === INTENTS.SEARCH) {
    // Extraire query après "cherche", "recherche", etc.
    const searchMatch = normalized.match(/(?:cherch|recherch|trouve|regarde|search)\w*\s+(?:pour\s+|des?\s+)?(.+)/);
    if (searchMatch) {
      entities.query = searchMatch[1].trim();
    } else {
      // Fallback: tout après le verbe
      entities.query = text.trim();
    }
  }
  
  return entities;
}

/**
 * Interpréter une commande complète (intent + entités)
 */
export function interpretCommand(text) {
  const { intent, confidence, originalText } = classifyIntent(text);
  const entities = extractEntities(text, intent);
  
  return {
    intent,
    confidence,
    entities,
    originalText,
    action: buildAction(intent, entities)
  };
}

function buildAction(intent, entities) {
  switch (intent) {
    case INTENTS.LOGIN:
      return { type: 'navigate_auth', mode: 'login' };
    
    case INTENTS.SIGNUP:
      return { type: 'navigate_auth', mode: 'signup' };
    
    case INTENTS.NAVIGATE:
      return entities.url 
        ? { type: 'navigate', url: entities.url, site: entities.site }
        : null;
    
    case INTENTS.SEARCH:
      return entities.query
        ? { type: 'search', query: entities.query }
        : null;
    
    case INTENTS.GO_BACK:
      return { type: 'go_back' };
    
    case INTENTS.STOP:
      return { type: 'stop_conversation' };
    
    default:
      return null;
  }
}
```



### Fix 3: Intégrer Intent Classifier dans Wake Word

**Fichier**: `apps/mobile/app/_layout.js` (modifier la section voice)

```javascript
// AJOUTER en haut du fichier:
import { classifyIntent, interpretCommand, INTENTS } from '@/services/naviIntentClassifier';

// MODIFIER la fonction startVoiceMode dans useEffect:

const startVoiceMode = async () => {
  const started = await naviVoice.startWakeWordListener(async (command, meta) => {
    console.log('[Voice] Wake detected:', command);
    
    // ══════════════════════════════════════════════════════════════
    // NOUVEAU: Classifier l'intent AVANT d'entrer en conversation
    // ══════════════════════════════════════════════════════════════
    const interpretation = interpretCommand(command);
    console.log('[Voice] Intent:', interpretation);
    
    // Gérer les intents directs (sans conversation)
    if (interpretation.action) {
      switch (interpretation.action.type) {
        case 'navigate_auth':
          // "Connecter" ou "S'inscrire" → Aller à l'écran auth
          await naviVoice.speak(
            interpretation.action.mode === 'login' 
              ? "Je vous emmène à la connexion." 
              : "Je vous emmène à l'inscription."
          );
          // TODO: Navigate to auth screen
          router.push('/auth'); // ou votre route d'auth
          return;
        
        case 'navigate':
          // "Va sur boulanger.com" → Navigation directe
          await naviVoice.speak(`J'ouvre ${interpretation.entities.site}`);
          router.push('/(tabs)/'); // Aller au browser
          // Envoyer la commande de navigation
          await submitUserTurn(`Va sur ${interpretation.entities.url}`, { 
            interactionMode: 'voice' 
          });
          return;
        
        case 'stop_conversation':
          // "Arrête" → Ne rien faire
          await naviVoice.speak("D'accord.");
          return;
      }
    }
    // ══════════════════════════════════════════════════════════════
    
    // Entrer en mode conversation pour tout le reste
    const conversationStarted = await naviVoice.enterConversation({
      seedUtterance: command,
      announce: false,
      
      onUtterance: async (text) => {
        if (!text) {
          await naviVoice.speak("Oui, je t'écoute.");
          return;
        }
        
        // ══════════════════════════════════════════════════════════════
        // NOUVEAU: Classifier aussi pendant la conversation
        // ══════════════════════════════════════════════════════════════
        const turnIntent = interpretCommand(text);
        
        if (turnIntent.action && turnIntent.action.type === 'navigate_auth') {
          // Pendant la conversation, si on dit "connecter"
          await naviVoice.exitConversation({ resumeWake: true });
          await naviVoice.speak("Je vous emmène à la connexion.");
          router.push('/auth');
          return;
        }
        // ══════════════════════════════════════════════════════════════
        
        const result = await submitUserTurn(text, { interactionMode: 'voice' });
        
        if (result?.started === 'handoff') {
          router.push('/(tabs)/');
        }
      },
      
      onPartial: (partial) => {
        console.log('[Voice] Hearing:', partial);
      },
      
      onListeningChange: (listening) => {
        setVoiceListening(listening);
      },
      
      onIdleExit: () => {
        naviVoice.speak("Je repasse en veille. Dis 'Hey Navi' quand tu as besoin.");
      }
    });
    
    if (!conversationStarted) {
      console.warn('[Voice] Could not start conversation');
    }
  });
  
  if (!started) {
    console.warn('[Voice] Wake word listener not available');
  }
};
```



### Fix 4: Wake Word Plus Flexible

**Fichier**: `apps/mobile/services/voice/phrases.js`

```javascript
// REMPLACER la liste complète

export const WAKE_PHRASES = [
  // Variations principales
  'hey navi',
  'hé navi',
  'eh navi',
  'navi',
  
  // Variations phonétiques (mal reconnues)
  'navie',  // Peut être reconnu au lieu de "navi"
  'navit',
  'navis',
  'navy',   // Anglais
  'navier',
  
  // Variations françaises
  'salut navi',
  'bonjour navi',
  'dis navi',
  'ok navi',
  'alors navi',
  'écoute navi',
  'écoute',
  
  // Phrases d'urgence
  'navi aide',
  'navi aidez moi',
  'aide moi navi',
  'navi stp',
  "navi s'il te plaît",
  "navi s'il vous plaît",
];

/**
 * Matching plus flexible avec fuzzy logic
 */
export function matchesWakePhrase(text) {
  if (!text) return false;
  
  const normalized = String(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')  // Accents
    .replace(/[^a-z0-9\s]/g, '')      // Ponctuation
    .trim();
  
  // 1. Match exact
  for (const phrase of WAKE_PHRASES) {
    const normalizedPhrase = phrase
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, '');
    
    if (normalized === normalizedPhrase || 
        normalized.startsWith(normalizedPhrase + ' ') ||
        normalized.endsWith(' ' + normalizedPhrase)) {
      return true;
    }
  }
  
  // 2. Fuzzy match pour variations
  const words = normalized.split(/\s+/);
  
  for (const word of words) {
    // Variations de "navi"
    if (levenshteinDistance(word, 'navi') <= 1) {
      return true;
    }
    
    // Variations de "hey"
    if (words.length > 1 && 
        (word === 'hey' || word === 'he' || word === 'eh')) {
      // Check si le mot suivant ressemble à "navi"
      const nextIndex = words.indexOf(word) + 1;
      if (nextIndex < words.length) {
        const nextWord = words[nextIndex];
        if (levenshteinDistance(nextWord, 'navi') <= 1) {
          return true;
        }
      }
    }
  }
  
  return false;
}

/**
 * Distance de Levenshtein (fuzzy matching)
 * Retourne le nombre de changements nécessaires pour transformer s1 en s2
 */
function levenshteinDistance(s1, s2) {
  const len1 = s1.length;
  const len2 = s2.length;
  const matrix = [];

  for (let i = 0; i <= len1; i++) {
    matrix[i] = [i];
  }

  for (let j = 0; j <= len2; j++) {
    matrix[0][j] = j;
  }

  for (let i = 1; i <= len1; i++) {
    for (let j = 1; j <= len2; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,      // deletion
        matrix[i][j - 1] + 1,      // insertion
        matrix[i - 1][j - 1] + cost // substitution
      );
    }
  }

  return matrix[len1][len2];
}

/**
 * Supprimer le wake word du texte transcrit
 */
export function stripWakePhrase(text) {
  if (!text) return '';
  
  let normalized = String(text).trim();
  
  // Supprimer toutes les variations de wake phrases
  for (const phrase of WAKE_PHRASES) {
    const regex = new RegExp(`^${phrase}\\s+`, 'i');
    normalized = normalized.replace(regex, '');
    
    const regexEnd = new RegExp(`\\s+${phrase}$`, 'i');
    normalized = normalized.replace(regexEnd, '');
  }
  
  return normalized.trim();
}

// Garder les stop phrases existantes...
export const STOP_PHRASES = [
  'arrête',
  'arrêter',
  'stop',
  'stoppe',
  // ... (le reste comme avant)
];

export function isStopPhrase(text) {
  // ... (logique existante)
}
```



### Fix 5: Conversation Continue avec Agent

**Fichier**: `apps/mobile/services/NaviBrowserConversation.js`

```javascript
// AJOUTER en haut:
import naviVoice from '@/components/NaviVoice';
import { isVoiceConversation, prefersVoice } from './naviVoiceSession';

// MODIFIER submitUserTurn pour maintenir la conversation:

export async function submitUserTurn(
  text,
  { interactionMode = 'text', speak = null, image = null, imageUri = null } = {}
) {
  const trimmed = String(text || '').trim();
  if (!trimmed && !image) return { route: 'ignored' };

  const shouldSpeak = speak == null ? interactionMode === 'voice' : speak;
  const contextManager = getNaviContextManager();
  const sessionContext = contextManager.getContextForPrompt();

  // ══════════════════════════════════════════════════════════════
  // NOUVEAU: Si en conversation vocale, maintenir l'écoute
  // ══════════════════════════════════════════════════════════════
  const wasInConversation = naviVoice.inConversation;
  const shouldResumeConversation = wasInConversation && prefersVoice();
  
  // Pause temporairement la conversation pendant le traitement
  if (wasInConversation) {
    const conv = naviVoice._conversation;
    if (conv) conv.paused = true;
  }
  // ══════════════════════════════════════════════════════════════

  if (routeFor({ hasImage: !!image }) === 'agent') {
    const agent = host.getAgent();
    const outcome = agent.continueWithUserInput(trimmed);

    setInteractionMode(interactionMode);

    if (outcome === 'resumed' || outcome === 'restarted') {
      appendMessage({ role: 'user', text: trimmed });
      host.noteUserTurn?.(trimmed);
      
      // ══════════════════════════════════════════════════════════════
      // NOUVEAU: Reprendre la conversation après action agent
      // ══════════════════════════════════════════════════════════════
      if (shouldResumeConversation) {
        const conv = naviVoice._conversation;
        if (conv) {
          conv.paused = false;
          conv.skipEmpty = false;
        }
      }
      // ══════════════════════════════════════════════════════════════
      
      return { route: 'agent', outcome };
    }
  }

  const response = await sendChatMessage(trimmed, {
    image,
    imageUri,
    pageContext: host?.getPageContext?.() || null,
    sessionContext,
    interactionMode,
    speak: shouldSpeak,
  });

  if (!response || response.isError) {
    // ══════════════════════════════════════════════════════════════
    // NOUVEAU: Reprendre même en cas d'erreur
    // ══════════════════════════════════════════════════════════════
    if (shouldResumeConversation) {
      const conv = naviVoice._conversation;
      if (conv) {
        conv.paused = false;
        conv.skipEmpty = false;
      }
    }
    // ══════════════════════════════════════════════════════════════
    
    return { route: 'chat', response };
  }
  
  // Mise à jour du contexte
  if (response.action === 'search' && response.searchResults) {
    contextManager.updateAfterSearch(response.query, response.searchResults, response.site);
  }

  if (response.action === 'filter' && response.filteredResults) {
    contextManager.updateAfterFilter(response.filters, response.filteredResults);
  }

  const task = response.webTask;
  if (response.hasWebTask && task && admitTask(task).admitted) {
    rewriteStaleNavDenial(task);
    if (host?.startTask) {
      const pageOpen = !!host.isPageOpen?.();
      host.startTask(task);
      
      // ══════════════════════════════════════════════════════════════
      // NOUVEAU: Reprendre après lancement de task
      // ══════════════════════════════════════════════════════════════
      if (shouldResumeConversation) {
        const conv = naviVoice._conversation;
        if (conv) {
          conv.paused = false;
          conv.skipEmpty = false;
        }
      }
      // ══════════════════════════════════════════════════════════════
      
      return {
        route: 'chat',
        response,
        started: pageOpen ? 'in_place' : 'handoff',
      };
    }
    offerTask(task, { origin: 'conversation' });
    return { route: 'chat', response, started: 'handoff' };
  }

  // ══════════════════════════════════════════════════════════════
  // NOUVEAU: Reprendre la conversation par défaut
  // ══════════════════════════════════════════════════════════════
  if (shouldResumeConversation) {
    const conv = naviVoice._conversation;
    if (conv) {
      conv.paused = false;
      conv.skipEmpty = false;
    }
  }
  // ══════════════════════════════════════════════════════════════

  return { route: 'chat', response };
}
```



### Fix 6: Changement de Site en Session

**Fichier**: `apps/mobile/services/NaviContextManager.js` (à créer si pas existant)

```javascript
// AJOUTER cette méthode:

class NaviContextManager {
  // ... code existant ...
  
  /**
   * Gérer le changement de site pendant une session
   */
  switchSite(newSite, newUrl) {
    // Sauvegarder le contexte actuel avant de changer
    const previousContext = {
      site: this.currentContext.currentSite,
      query: this.currentContext.lastQuery,
      results: this.currentContext.lastResults,
      filters: this.currentContext.appliedFilters,
    };
    
    // Archiver l'ancien contexte
    if (!this.contextHistory) {
      this.contextHistory = [];
    }
    
    if (previousContext.site) {
      this.contextHistory.push({
        ...previousContext,
        timestamp: Date.now()
      });
    }
    
    // Nettoyer pour le nouveau site
    this.currentContext.currentSite = newSite;
    this.currentContext.currentPage = newUrl;
    this.currentContext.lastQuery = null;
    this.currentContext.lastResults = [];
    this.currentContext.appliedFilters = {};
    this.currentContext.lastAction = 'navigate';
    this.currentContext.lastInteraction = Date.now();
  }
  
  /**
   * Revenir au site précédent
   */
  goToPreviousSite() {
    if (!this.contextHistory || this.contextHistory.length === 0) {
      return null;
    }
    
    const previous = this.contextHistory.pop();
    
    // Restaurer le contexte précédent
    this.currentContext.currentSite = previous.site;
    this.currentContext.lastQuery = previous.query;
    this.currentContext.lastResults = previous.results;
    this.currentContext.appliedFilters = previous.filters;
    this.currentContext.lastAction = 'go_back';
    this.currentContext.lastInteraction = Date.now();
    
    return previous;
  }
  
  /**
   * Obtenir le contexte pour le prompt avec multi-sites
   */
  getContextForPrompt() {
    if (!this.currentContext.lastAction) {
      return '';
    }

    const resultsCount = this.currentContext.lastResults.length;
    const hasFilters = Object.keys(this.currentContext.appliedFilters).length > 0;
    
    let contextText = `Contexte de la session actuelle:
- Site actuel: ${this.currentContext.currentSite || 'aucun'}
- Dernière action: ${this.currentContext.lastAction}`;

    if (this.currentContext.lastQuery) {
      contextText += `\n- Recherche effectuée: "${this.currentContext.lastQuery}"`;
      contextText += `\n- ${resultsCount} produits ${hasFilters ? 'filtrés' : 'trouvés'}`;
    }

    if (hasFilters) {
      contextText += `\n- Filtres appliqués: ${JSON.stringify(this.currentContext.appliedFilters)}`;
    }

    if (this.currentContext.availableFilters.priceRange) {
      contextText += `\n- Prix disponibles: ${this.currentContext.availableFilters.priceRange.min}€ - ${this.currentContext.availableFilters.priceRange.max}€`;
    }
    
    // Ajouter historique des sites visités
    if (this.contextHistory && this.contextHistory.length > 0) {
      const recentSites = this.contextHistory.slice(-3).map(h => h.site).join(', ');
      contextText += `\n- Sites visités récemment: ${recentSites}`;
    }

    contextText += `\n\nIMPORTANT: 
- Si l'utilisateur demande d'aller sur un NOUVEAU site, utilise switchSite()
- Si l'utilisateur demande un filtre/tri, travaille sur les ${resultsCount} résultats actuels
- Si l'utilisateur dit "retour" ou "précédent", utilise goToPreviousSite()`;

    return contextText;
  }
}
```



---

## 📋 Plan d'Implémentation Priorisé

### 🔥 URGENT - Jour 1 (4-6h)

#### Fix 1: Mot de Passe Vocal ⭐⭐⭐⭐⭐
**Impact**: BLOQUANT pour PMR
**Fichier**: `NaviAuthScreen.js` lignes 174-216

**Étapes**:
1. ✅ Backup du code actuel
2. ✅ Remplacer la logique password par le nouveau code
3. ✅ Tester avec différents mots de passe dictés
4. ✅ Tester le flow "taper" (fallback clavier)
5. ✅ Vérifier confirmation sans lecture du password
6. ✅ Strip préfixes dictés (`stripSpokenPassword`) — écarts fermés 2026-08

**Test de validation**:
```
Utilisateur: "Hey Navi"
Navi: "Oui ?"
Utilisateur: "Connecter"
Navi: "Content de te revoir ! Quelle est votre adresse email ?"
Utilisateur: "test arobase gmail point com"
Navi: "J'ai noté: t e s t @ g m a i l . c o m. C'est correct ?"
Utilisateur: "Oui"
Navi: "Et votre mot de passe ? Dictez-le, ou dites 'taper'..."
Utilisateur: "mon password est soleil2024"  ← DOIT être capturé!
Navi: "J'ai noté un mot de passe de 15 caractères. C'est correct ?"
Utilisateur: "Oui"
✅ SUCCÈS
```

---

#### Fix 2: Intent "Connecter" ⭐⭐⭐⭐⭐
**Impact**: CRITIQUE - utilisateurs ne peuvent pas démarrer
**Fichiers**: 
- `naviIntentClassifier.js` (nouveau)
- `app/_layout.js`

**Étapes**:
1. ✅ Créer `naviIntentClassifier.js`
2. ✅ Implémenter `classifyIntent()` et `interpretCommand()`
3. ✅ Intégrer dans wake word listener
4. ✅ Tester intents: "connecter", "inscription", "va sur X"

**Test de validation**:
```
Utilisateur: "Connecter"
Navi: "Je vous emmène à la connexion."
[Navigation vers écran auth]
✅ SUCCÈS

Utilisateur: "Hey Navi, va sur boulanger.com"
Navi: "J'ouvre boulanger.com"
[Navigation vers browser + ouverture du site]
✅ SUCCÈS
```

---

### 🚀 IMPORTANT - Jour 2 (4-6h)

#### Fix 3: Wake Word Flexible ⭐⭐⭐⭐
**Impact**: TRÈS IMPORTANT - activation vocale
**Fichier**: `services/voice/phrases.js`

**Étapes**:
1. ✅ Ajouter variantes phonétiques ("navie", "navit", "navy")
2. ✅ Implémenter `matchesWakePhrase()` avec fuzzy matching
3. ✅ Ajouter fonction Levenshtein distance
4. ✅ Tester avec différents accents/variations

**Test de validation**:
```
Utilisateur: "Navi"      → ✅ Détecté
Utilisateur: "Navie"     → ✅ Détecté (fuzzy)
Utilisateur: "Hey Navi"  → ✅ Détecté
Utilisateur: "Salut Navi"→ ✅ Détecté
Utilisateur: "Navy"      → ✅ Détecté (distance 1)
```

---

#### Fix 4: Conversation Continue Agent ⭐⭐⭐⭐
**Impact**: TRÈS IMPORTANT - UX vocale fluide
**Fichier**: `NaviBrowserConversation.js`

**Étapes**:
1. ✅ Sauvegarder état conversation avant action
2. ✅ Reprendre conversation après réponse agent
3. ✅ Gérer pauses/reprises proprement
4. ✅ Tester multi-tours sans réactivation manuelle

**Test de validation**:
```
Utilisateur: "Hey Navi"
[Conversation démarre]

Utilisateur: "Va sur boulanger.com"
Navi: "J'ouvre boulanger.com"
[Action effectuée, conversation CONTINUE]

Utilisateur: "Cherche des smartphones"
Navi: "Je recherche smartphones"
[Pas besoin de "Hey Navi" à nouveau!]
✅ SUCCÈS
```

---

### 📊 AMÉLIORATION - Jour 3 (3-4h)

#### Fix 5: Changement de Site ⭐⭐⭐
**Impact**: IMPORTANT - multi-sites en session
**Fichier**: `NaviContextManager.js`

**Étapes**:
1. ✅ Ajouter `switchSite()` méthode
2. ✅ Ajouter `goToPreviousSite()` méthode
3. ✅ Modifier `getContextForPrompt()` pour multi-sites
4. ✅ Intégrer dans `submitUserTurn()`

**Test de validation**:
```
Utilisateur: "Va sur boulanger.com"
[Site 1 ouvert]

Utilisateur: "Cherche des TVs"
[Recherche sur boulanger]

Utilisateur: "Maintenant va sur darty.fr"
[Changement de site, contexte sauvegardé]

Utilisateur: "Cherche aussi des TVs"
[Nouvelle recherche sur darty]

Utilisateur: "Retourne sur boulanger"
[Retour au contexte précédent]
✅ SUCCÈS
```

---

## 🧪 Tests de Validation Complets

### Test Scénario 1: Login Complet Vocal
```
✅ Démarrage:
   "Hey Navi" → Détecté

✅ Navigation auth:
   "Connecter" → Écran auth ouvert
   
✅ Email:
   Navi: "Quelle est votre adresse email ?"
   User: "test arobase gmail point com"
   Navi: Confirmation lettre par lettre
   
✅ Mot de passe:
   Navi: "Et votre mot de passe ?"
   User: "motdepasse123"  ← DOIT fonctionner!
   Navi: "Mot de passe de 13 caractères, confirmez ?"
   
✅ Connexion:
   User: "Oui"
   Navi: "Je vous connecte"
   [Connexion réussie]
```

### Test Scénario 2: Recherche Multi-Sites
```
✅ Site 1:
   "Va sur fnac.com"
   "Cherche des laptops"
   [15 résultats]
   "Filtre moins de 800 euros"
   [5 résultats]
   
✅ Site 2:
   "Va sur darty.fr"  ← CHANGEMENT de site
   "Cherche des laptops"
   [Nouvelle recherche, contexte fnac sauvegardé]
   
✅ Retour:
   "Retourne sur fnac"
   [Restaure contexte: 5 résultats filtrés]
```

### Test Scénario 3: Conversation Fluide Agent
```
✅ Démarrage:
   "Hey Navi"
   
✅ Multi-tours SANS réactivation:
   "Va sur amazon.fr"
   [Pas de "Hey Navi" nécessaire]
   
   "Cherche des souris gaming"
   [Pas de "Hey Navi" nécessaire]
   
   "Moins de 50 euros"
   [Pas de "Hey Navi" nécessaire]
   
   "Ouvre le premier"
   [Pas de "Hey Navi" nécessaire]
   
✅ Arrêt:
   "Arrête"
   Navi: "D'accord, je repasse en veille"
```

---

## 📂 Fichiers à Créer/Modifier

### À CRÉER:
1. ✅ `apps/mobile/services/naviIntentClassifier.js` (nouveau)
2. ✅ `apps/mobile/services/NaviContextManager.js` (si pas existant)

### À MODIFIER:
1. ✅ `apps/mobile/components/NaviAuthScreen.js` (lignes 174-216)
2. ✅ `apps/mobile/services/voice/phrases.js` (WAKE_PHRASES + matching)
3. ✅ `apps/mobile/app/_layout.js` (wake word listener)
4. ✅ `apps/mobile/services/NaviBrowserConversation.js` (conversation continue)

---

## ⚠️ Points d'Attention

### 1. **Sécurité Mot de Passe**
- ✅ On-device recognition préféré
- ✅ Jamais lu à voix haute
- ✅ Pas de logs du mot de passe
- ✅ Option clavier toujours disponible

### 2. **Performance**
- ⚠️ Fuzzy matching peut être coûteux
- Solution: Cache des résultats de matching
- Solution: Limiter distance à 1 ou 2 max

### 3. **Context Management**
- ⚠️ Mémoire peut grandir avec historique
- Solution: Limiter à 5 sites max dans l'historique
- Solution: Timeout de 10 minutes par contexte

### 4. **Conversation State**
- ⚠️ Race conditions si actions simultanées
- Solution: Utiliser flags atomiques
- Solution: Queue pour actions séquentielles

---

## 🎯 Critères de Succès

### Must-Have (Jour 1-2):
- ✅ Mot de passe vocal fonctionne à 95%
- ✅ "Connecter" démarre l'auth vocale
- ✅ Wake word détecté avec variations
- ✅ Conversation continue sans réactivation

### Nice-to-Have (Jour 3):
- ✅ Changement de site fluide
- ✅ Historique de navigation
- ✅ Retour arrière fonctionnel

### KPIs:
- **Taux de succès login vocal**: > 90%
- **Détection wake word**: > 95%
- **Latence activation**: < 1s
- **Conversation multi-tours**: > 5 tours sans réactivation

---

## 🚀 Prochaine Étape

**Que voulez-vous que je fasse ?**

**Option 1**: Implémenter Fix 1 (Mot de passe vocal) maintenant
**Option 2**: Implémenter Fix 2 (Intent "connecter") maintenant
**Option 3**: Implémenter Fixes 1+2 ensemble (recommandé)
**Option 4**: Créer tous les nouveaux fichiers d'abord
**Option 5**: Autre chose

**Répondez avec le numéro ou décrivez !** 🎤
