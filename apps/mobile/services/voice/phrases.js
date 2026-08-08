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

  // Phrases d'aide
  'navi aide',
  'navi aidez moi',
  'navi aide moi',
  'aide moi navi',
  'navi stp',
  'navi sil te plait',
  'navi s\'il te plaît',
];

/**
 * French STT mishearings of « Navi » that may appear anywhere a wake phrase does
 * (alone, after a carrier, or before a command).
 */
export const WAKE_ASR_ALIASES = [
  'mavi',
  'nahvi',
  'narvi',
  'nawi',
  'nawie',
  'knavi',
  'naviie',
  'nanvi',
  'navii',
  'navye',
  'navee',
  'navi e',
  'hey mavi',
  'hey nahvi',
  'ok mavi',
  'salut mavi',
  'navy',
  'navie',
];

/**
 * Aliases that only wake when they ARE the whole short utterance (1–2 tokens).
 * Prevents « c'est la vie » / ordinary chat from waking Navi.
 */
export const WAKE_SHORT_ONLY_ALIASES = [
  'ma vie',
  'la vie',
  'lavis',
  'l avis',
];

/** Never treat these as a fuzzy « Navi », even if close by edit distance. */
const WAKE_DENY_WORDS = new Set([
  'ravi',
  'nazi',
  'navire',
  'navigation',
  'navette',
  'naitre',
  'naître',
  'avis',
]);

const WAKE_CARRIERS = new Set([
  'hey',
  'he',
  'eh',
  'ok',
  'salut',
  'bonjour',
  'dis',
  'alors',
  'ecoute',
]);

function allWakeExactPhrases() {
  return [...WAKE_PHRASES, ...WAKE_ASR_ALIASES];
}

/**
 * TWO MEANINGS THAT WERE ONE LIST.
 *
 * `STOP_PHRASES` held both « arrête » (stop listening) and « c'est tout »
 * (I have finished my sentence), and `isStopPhrase` matched with `startsWith`
 * and `includes`. So:
 *
 *   « arrête la vidéo »            → session ended, command lost
 *   « mets en pause la vidéo »     → session ended
 *   « stoppe le téléchargement »   → session ended
 *   « cherche un hôtel, c'est tout » → session ended, query thrown away
 *
 * Every one of those is a normal thing to say to a browser assistant, and all
 * four were swallowed. Splitting the list is what makes them distinguishable;
 * matching the WHOLE utterance is what stops a direct object from being eaten.
 */

/** Stop listening. The conversation is over. */
export const END_SESSION_PHRASES = [
  'arrete',
  'arreter',
  'stop',
  'stoppe',
  'arrete decouter',
  'arrete de mecouter',
  'arrete ca',
  'ca suffit',
  'ok merci',
  'merci navi',
  'au revoir',
  'bye',
  'a plus',
  'ciao',
  'va dormir',
  'en veille',
  'mets en pause',
  'reviens plus tard',
  'silence',
  'tais toi',
  'chut',
];

/**
 * I have finished speaking — send it now, do not wait for the silence timer.
 *
 * These are STRIPPED from the command before it is dispatched, which is the
 * whole point: « cherche un hôtel, c'est tout » has to arrive as « cherche un
 * hôtel », not as nothing at all.
 */
export const END_TURN_PHRASES = [
  'cest tout',
  'cest bon',
  'jai fini',
  'jai termine',
  'voila',
  'termine',
  'envoie',
  'vas y',
  // ASR mishearings of « c'est tout ».
  'si tous',
  'si tout',
  'sitout',
  'ces tout',
];

/** @deprecated Kept so older imports keep resolving. Prefer the two above. */
export const STOP_PHRASES = [...END_SESSION_PHRASES, ...END_TURN_PHRASES];

/** Politeness that may wrap a stop phrase without changing what it means. */
const COURTESY = [
  'stp',
  'svp',
  'sil te plait',
  'sil vous plait',
  'merci',
  'ok',
  'oui',
  'bon',
  'alors',
  'navi',
  'hey navi',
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

function phraseMatchesNormalized(normalized, phrase) {
  const p = normalize(phrase);
  if (!p) return false;
  return (
    normalized === p ||
    normalized.startsWith(`${p} `) ||
    normalized.includes(` ${p} `)
  );
}

function isDeniedWakeToken(word) {
  const w = normalize(word).replace(/'/g, '');
  if (!w) return true;
  if (WAKE_DENY_WORDS.has(w)) return true;
  // Long words that merely contain "nav" (navigation, naviguer…).
  if (w.length >= 8 && w.startsWith('nav')) return true;
  return false;
}

/** Token looks like a misheard « Navi » (not a deny-listed word). */
function looksLikeNaviToken(word, { maxDistance = 2 } = {}) {
  const w = normalize(word).replace(/'/g, '');
  if (!w || w.length < 3 || w.length > 8) return false;
  if (isDeniedWakeToken(w)) return false;
  // Bare fuzzy: n… or m… (covers « mavi »); still require proximity to navi.
  if (!(w.startsWith('n') || w.startsWith('m'))) return false;
  return levenshteinDistance(w, 'navi') <= maxDistance;
}

function matchExactWake(normalized) {
  return allWakeExactPhrases().some((phrase) => phraseMatchesNormalized(normalized, phrase));
}

function matchShortOnlyAlias(normalized) {
  const words = normalized.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 2) return false;
  return WAKE_SHORT_ONLY_ALIASES.some((alias) => normalize(alias) === normalized);
}

function matchCarrierPlusNavi(normalized) {
  const words = normalized.split(/\s+/).filter(Boolean);
  if (words.length < 2) return false;
  for (let i = 0; i < words.length - 1; i += 1) {
    const carrier = words[i].replace(/'/g, '');
    if (!WAKE_CARRIERS.has(carrier)) continue;
    if (looksLikeNaviToken(words[i + 1], { maxDistance: 2 })) return true;
  }
  return false;
}

function matchBareNaviShortUtterance(normalized) {
  const words = normalized.split(/\s+/).filter(Boolean);
  // Short transcripts only — avoid waking mid-conversation on a near-miss word.
  if (words.length === 0 || words.length > 3) return false;
  return words.some((word) => looksLikeNaviToken(word, { maxDistance: 2 }));
}

export function matchesWakePhrase(text) {
  const normalized = normalize(text);
  if (!normalized) return false;

  if (matchExactWake(normalized)) return true;
  if (matchShortOnlyAlias(normalized)) return true;
  if (matchCarrierPlusNavi(normalized)) return true;
  if (matchBareNaviShortUtterance(normalized)) return true;

  return false;
}

/**
 * Strip the wake phrase off the front of a transcript.
 * "hey navi va sur med.tn" → "va sur med.tn"
 * Also strips ASR aliases and carrier + fuzzy name.
 */
export function stripWakePhrase(text) {
  let rest = String(text || '').trim();
  let normalized = normalize(rest);
  if (!normalized) return '';

  const phrases = [
    ...allWakeExactPhrases(),
    ...WAKE_SHORT_ONLY_ALIASES,
  ].sort((a, b) => normalize(b).length - normalize(a).length);

  for (const phrase of phrases) {
    const p = normalize(phrase);
    if (!p) continue;
    if (normalized === p) return '';
    if (normalized.startsWith(`${p} `)) {
      const rawParts = rest.split(/\s+/);
      const phraseWords = p.split(/\s+/).length;
      rest = rawParts.slice(phraseWords).join(' ');
      normalized = normalize(rest);
      break;
    }
  }

  // Carrier + fuzzy Navi at the front: « hey mavi ouvre … »
  const words = normalized.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    const carrier = words[0].replace(/'/g, '');
    if (
      WAKE_CARRIERS.has(carrier) &&
      looksLikeNaviToken(words[1], { maxDistance: 2 })
    ) {
      rest = rest.split(/\s+/).slice(2).join(' ');
      normalized = normalize(rest);
    }
  } else if (words.length === 1 && looksLikeNaviToken(words[0], { maxDistance: 2 })) {
    return '';
  }

  // Bare fuzzy first token on a short remaining wake.
  const again = normalize(rest).split(/\s+/).filter(Boolean);
  if (again.length >= 1 && again.length <= 3 && looksLikeNaviToken(again[0], { maxDistance: 2 })) {
    rest = rest.split(/\s+/).slice(1).join(' ');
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

/** Strip leading/trailing politeness so « stp arrête merci » still reads as « arrête ». */
function stripCourtesy(normalized) {
  let text = normalized;
  let changed = true;
  while (changed) {
    changed = false;
    for (const word of COURTESY) {
      const w = normalize(word);
      if (!w) continue;
      if (text === w) return '';
      if (text.startsWith(`${w} `)) {
        text = text.slice(w.length + 1);
        changed = true;
      }
      if (text.endsWith(` ${w}`)) {
        text = text.slice(0, -(w.length + 1));
        changed = true;
      }
    }
  }
  return text.trim();
}

/**
 * Words, apostrophes removed.
 *
 * `normalize` deliberately KEEPS the apostrophe (« aujourd'hui » is one word),
 * but the phrase tables are written without it — `cest tout`, `jai fini`. So
 * every comparison in this file has to be apostrophe-insensitive, or
 * « …, c'est tout » never matches the entry that exists for exactly it.
 */
function phraseWords(text) {
  return normalize(text)
    .replace(/'/g, '')
    .split(/\s+/)
    .filter(Boolean);
}

/** Same tolerance the wake path has always had, which the stop path never did. */
function fuzzyEquals(a, b) {
  if (a === b) return true;
  // FIVE, NOT FOUR. At four characters a single edit is as likely to be a
  // different word as a mishearing — « stop » and « step » are one edit apart
  // and mean unrelated things, and « stop » is itself exactly four. Short stop
  // words must match exactly; « arrete »/« areter » and « stoppe » are long
  // enough that one edit really is a slip.
  if (a.length < 5 || b.length < 5) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  return levenshteinDistance(a, b) <= 1;
}

function matchesWholeUtterance(normalized, phrases) {
  const core = stripCourtesy(normalized).replace(/'/g, '');
  if (!core) return false;
  return phrases.some((phrase) => fuzzyEquals(core, phraseWords(phrase).join(' ')));
}

/**
 * Does the utterance END with this phrase, and if so what came before it?
 *
 * Compared WORD BY WORD rather than as a string suffix. A suffix test has to
 * agree with the phrase table about apostrophes and punctuation — « …hôtel à
 * Tunis, c'est tout » does not end with the stored « cest tout » — and slicing
 * by phrase length then mis-cuts the raw text, because the spoken form is
 * longer than the stored one.
 *
 * @returns {string|null} the command with the phrase removed, or null
 */
function splitTrailingPhrase(raw, phrase) {
  const rawWords = String(raw || '').trim().split(/\s+/).filter(Boolean);
  const target = phraseWords(phrase);
  if (target.length === 0 || rawWords.length <= target.length) return null;

  const tail = rawWords.slice(-target.length).map((word) => phraseWords(word).join(''));
  if (tail.join(' ') !== target.join(' ')) return null;

  return rawWords
    .slice(0, rawWords.length - target.length)
    .join(' ')
    .replace(/[\s,;.!?]+$/, '')
    .trim();
}

/**
 * What kind of thing did the user just say?
 *
 *   end_session  stop listening — « arrête », « tais-toi », « au revoir »
 *   end_turn     I have finished the sentence — send it now
 *   command      everything else, including « arrête la vidéo »
 *
 * `command` carries the text with any trailing end-of-turn phrase removed, so
 * « cherche un hôtel, c'est tout » dispatches as « cherche un hôtel ».
 *
 * THE RULE THAT FIXES THE BUG: `end_session` requires the stop phrase to BE the
 * utterance (give or take politeness). A stop word with a direct object after
 * it — « arrête **la vidéo** » — is an instruction about the page, and the old
 * `startsWith` match ate it.
 *
 * @param {string} text
 * @returns {{kind: 'end_session'|'end_turn'|'command', command: string}}
 */
export function classifyUtterance(text) {
  const raw = String(text || '').trim();
  const normalized = normalize(raw);
  if (!normalized) return { kind: 'command', command: '' };

  if (matchesWholeUtterance(normalized, END_SESSION_PHRASES)) {
    return { kind: 'end_session', command: '' };
  }

  if (matchesWholeUtterance(normalized, END_TURN_PHRASES)) {
    // Nothing but "that's all" — there is no command to send, but the user has
    // finished rather than dismissed us.
    return { kind: 'end_turn', command: '' };
  }

  // A trailing « …, c'est tout ». Cut it off and send what came before.
  // Longest phrase first, so « c'est tout » wins over a shorter overlap.
  for (const phrase of [...END_TURN_PHRASES].sort(
    (a, b) => phraseWords(b).length - phraseWords(a).length || b.length - a.length
  )) {
    const kept = splitTrailingPhrase(raw, phrase);
    if (kept) return { kind: 'end_turn', command: kept };
  }

  return { kind: 'command', command: raw };
}

/**
 * @deprecated Conflates "stop listening" with "I've finished talking", and
 * cannot tell « arrête » from « arrête la vidéo ». Use `classifyUtterance`.
 * Kept so existing imports keep working; it now answers only the first question.
 */
export function isStopPhrase(text) {
  return classifyUtterance(text).kind === 'end_session';
}

/**
 * Words that cannot end a sentence.
 *
 * A trailing « et », « à », « sur » means the speaker is mid-clause — they
 * paused to think, they did not finish. Settling there sends half a request
 * (« cherche un aspirateur sur ») and the user has to start again, which is
 * indistinguishable from the app being slow.
 */
const DANGLING_WORDS = [
  'et', 'ou', 'a', 'à', 'de', 'du', 'des', 'le', 'la', 'les', 'un', 'une',
  'pour', 'sur', 'dans', 'avec', 'chez', 'vers', 'par', 'en', 'au', 'aux',
  'puis', 'ensuite', 'que', 'qui', 'mon', 'ma', 'mes', 'ce', 'cette', 'plus',
  'moins', 'genre', 'style', 'euh', 'heu',
];

/**
 * Is this transcript obviously unfinished?
 *
 * Used to grant ONE extension of the end-of-utterance timer rather than
 * settling. Deliberately conservative: it only fires on a dangling function
 * word or an open quote, never on "this sounds short".
 *
 * @param {string} text partial transcript at the moment silence was detected
 * @returns {boolean}
 */
export function looksUnfinished(text) {
  const normalized = normalize(text);
  if (!normalized) return false;

  const words = normalized.split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;

  // A single word is a command (« stop », « oui »), not a dangling clause.
  if (words.length < 2) return false;

  const last = words[words.length - 1].replace(/'/g, '');
  if (DANGLING_WORDS.includes(last)) return true;

  // « cherche moi un hôtel, » — a comma the recogniser kept means more coming.
  return /[,;:]\s*$/.test(String(text || '').trim());
}

/** Phrases that mean "run Adapter" (apply reading mode). */
export const ADAPT_VOICE_PHRASES = [
  'adapter',
  'adapte',
  'adapte la page',
  'adapter la page',
  'adapte cette page',
  'adapter cette page',
  'mode lecture',
];

/** Phrases that mean "re-speak / simplify the adapted page summary". */
export const EXPLAIN_VOICE_PHRASES = [
  'explique',
  'explique moi',
  'explique-moi',
  'explique moi ca',
  'explique-moi ca',
  'explique moi simplement',
  'explique-moi simplement',
  'explique simplement',
  'resume',
  'resume moi',
  'resume simplement',
  'resume la page',
  'resumer',
  'resumer moi',
  'resumer simplement',
  'resumer la page',
  'fais un resume',
  'fais moi un resume',
  'en langage simple',
  'plus simplement',
];

/** Phrases that mean "undo Adapter". */
export const RESTORE_VOICE_PHRASES = [
  'retablir',
  'retablir la page',
  'annule l adaptation',
  'annuler l adaptation',
  'page normale',
  'remettre la page',
];

/**
 * Voice shortcuts for the page-adaptation control (Adapter / Rétablir).
 *
 * Whole-utterance only — « adapter le panier » must still reach Agent 5.
 *
 * @returns {'adapt'|'restore'|null}
 */
export function isAdaptVoiceCommand(text) {
  const normalized = normalize(text);
  if (!normalized) return null;
  if (matchesWholeUtterance(normalized, ADAPT_VOICE_PHRASES)) return 'adapt';
  if (matchesWholeUtterance(normalized, RESTORE_VOICE_PHRASES)) return 'restore';
  return null;
}

/**
 * « Explique-moi » / « résume simplement » — re-speak adapted summary.
 * @returns {boolean}
 */
export function isExplainVoiceCommand(text) {
  const normalized = normalize(text);
  if (!normalized) return false;
  return matchesWholeUtterance(normalized, EXPLAIN_VOICE_PHRASES);
}

export function randomExitMessage() {
  return EXIT_MESSAGES[Math.floor(Math.random() * EXIT_MESSAGES.length)];
}

export const WAKE_CONTEXTUAL_STRINGS = [
  'Navi',
  'Navie',
  'Navy',
  'Mavi',
  'Nahvi',
  'Hey Navi',
  'Hey Mavi',
  'Salut Navi',
  'Bonjour Navi',
  'Dis Navi',
  'Écoute Navi',
  'Ok Navi',
  'Ma vie',
  'Navi aide',
  'Aide',
  'Connecter',
  'Connexion',
  'Inscription',
];
