/**
 * NAVI - Intent Classifier
 * 
 * Classifier les intents utilisateur à partir du texte transcrit
 * pour permettre des commandes directes comme "connecter", "va sur X", etc.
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
      'youtube': 'youtube.com',
      'facebook': 'facebook.com',
      'twitter': 'twitter.com',
      'instagram': 'instagram.com',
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
