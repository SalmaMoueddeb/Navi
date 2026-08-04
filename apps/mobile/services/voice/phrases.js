/** Shared wake / stop phrase helpers for all STT backends (PMR-oriented). */

export const WAKE_PHRASES = [
  // Variations principales
  'hey navi',
  'eh navi',
  'he navi',
  'hé navi',
  'navi',
  
  // Variations phonétiques (mal reconnues par STT)
  'navie',
  'navit',
  'navis',
  'navy',
  'navier',
  'naby',
  
  // Variations françaises
  'ok navi',
  'salut navi',
  'bonjour navi',
  'dis navi',
  'alors navi',
  'ecoute navi',
  'écoute navi',
  'écoute',
  
  // Phrases d'aide
  'navi aide',
  'navi aidez moi',
  'navi aide moi',
  'aide moi navi',
  'navi stp',
  'navi sil te plait',
  'navi s\'il te plaît',
];

export const STOP_PHRASES = [
  'arrete',
  'arreter',
  'stop',
  'stoppe',
  'arrete decouter',
  'arrete de mecouter',
  'arrete ca',
  'sil te plait arrete',
  'merci arrete',
  'cest bon',
  'cest tout',
  'ca suffit',
  'jai fini',
  // ASR mishearings of « c'est tout »
  'si tous',
  'si tout',
  'sitout',
  'ok merci',
  'merci navi',
  'au revoir',
  'bye',
  'a plus',
  'ciao',
  'va dormir',
  'en veille',
  'pause',
  'mets en pause',
  'reviens plus tard',
  'silence',
  'tais toi',
];

const EXIT_MESSAGES = [
  "D'accord, je repasse en veille. À bientôt !",
  'Compris, je m\'arrête. Dis « Hey Navi » quand tu as besoin.',
  'Pas de problème, je te laisse. À plus !',
  'Ok, je me mets en pause. Appelle-moi si besoin.',
];

export function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Distance de Levenshtein pour fuzzy matching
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
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      );
    }
  }

  return matrix[len1][len2];
}

export function matchesWakePhrase(text) {
  const normalized = normalize(text);
  if (!normalized) return false;
  
  // 1. Match exact ou au début/fin
  const exactMatch = WAKE_PHRASES.some((phrase) => {
    const p = normalize(phrase);
    return normalized === p || normalized.startsWith(`${p} `) || normalized.includes(` ${p} `);
  });
  
  if (exactMatch) return true;
  
  // 2. Fuzzy matching pour variations phonétiques
  const words = normalized.split(/\s+/);
  
  for (const word of words) {
    // Variations de "navi" avec distance <= 1
    if (word.length >= 3 && levenshteinDistance(word, 'navi') <= 1) {
      return true;
    }
    
    // Check "hey" + mot suivant proche de "navi"
    if ((word === 'hey' || word === 'he' || word === 'eh') && words.length > 1) {
      const idx = words.indexOf(word);
      if (idx >= 0 && idx < words.length - 1) {
        const nextWord = words[idx + 1];
        if (nextWord.length >= 3 && levenshteinDistance(nextWord, 'navi') <= 1) {
          return true;
        }
      }
    }
  }
  
  return false;
}

/**
 * Strip the wake phrase off the front of a transcript.
 * "hey navi va sur med.tn" → "va sur med.tn"
 */
export function stripWakePhrase(text) {
  let rest = String(text || '').trim();
  const normalized = normalize(rest);
  for (const phrase of [...WAKE_PHRASES].sort((a, b) => b.length - a.length)) {
    const p = normalize(phrase);
    if (normalized === p) return '';
    if (normalized.startsWith(`${p} `)) {
      // Approximate cut by phrase length on raw (Latin accents 1:1 after NFD strip).
      rest = rest.slice(phrase.length);
      break;
    }
    const idx = normalized.indexOf(p);
    if (idx === 0) {
      rest = rest.slice(p.length);
      break;
    }
  }
  return rest.replace(/^[\s,.!?:;]+/, '').trim();
}

export function containsWakePhrase(text) {
  return matchesWakePhrase(text);
}

/**
 * Pre-auth only: bare "connecter" / "inscription" without "Hey Navi".
 * Must NOT be in WAKE_PHRASES (false wakes while browsing).
 */
export function isDirectAuthPhrase(text) {
  const n = normalize(text);
  if (!n) return false;
  return (
    /\b(connexion|connecter|login|se connecter)\b/.test(n) ||
    /\b(inscri|creer un compte|nouveau compte|register|sign[\s-]?up|s inscrire)\b/.test(
      n
    )
  );
}

/** Wake match, optionally accepting direct auth phrases (welcome/auth only). */
export function shouldTriggerWake(text, { acceptDirectAuth = false } = {}) {
  if (containsWakePhrase(text)) return true;
  if (acceptDirectAuth && isDirectAuthPhrase(text)) return true;
  return false;
}

/**
 * Command seed after a wake hit: strip "Hey Navi", keep full text for direct auth.
 */
export function commandFromWakeTranscript(text, { acceptDirectAuth = false } = {}) {
  if (containsWakePhrase(text)) return stripWakePhrase(text);
  if (acceptDirectAuth && isDirectAuthPhrase(text)) {
    return String(text || '').trim();
  }
  return stripWakePhrase(text);
}

/** End conversation mode without treating as a command. */
export function isStopPhrase(text) {
  const n = normalize(text);
  if (!n) return false;
  // Exact or whole-utterance contains a stop phrase (prefer longer matches).
  const sorted = [...STOP_PHRASES].sort((a, b) => b.length - a.length);
  return sorted.some((phrase) => {
    const p = normalize(phrase);
    return n === p || n.startsWith(`${p} `) || n.endsWith(` ${p}`) || n.includes(` ${p} `);
  });
}

export function randomExitMessage() {
  return EXIT_MESSAGES[Math.floor(Math.random() * EXIT_MESSAGES.length)];
}

export const WAKE_CONTEXTUAL_STRINGS = [
  'Navi',
  'Navie',
  'Navy',
  'Hey Navi',
  'Salut Navi',
  'Bonjour Navi',
  'Dis Navi',
  'Écoute Navi',
  'Ok Navi',
  'Navi aide',
  'Aide',
  'Écoute',
  'Connecter',
  'Connexion',
  'Inscription',
];
