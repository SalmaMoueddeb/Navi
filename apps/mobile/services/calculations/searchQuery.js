/**
 * NAVI — extract the search term from a French/English utterance.
 *
 * Mirrors Agent5/agent5.py `_extract_query` on the device so clarification
 * answers and planner typing use the subject only, not « Chercher sur … ».
 */

const { normalizeText } = require('./textNormalize');

const QUERY_LEAD_INS = [
  'cherche des informations',
  'cherche des infos',
  'renseigne-moi sur',
  'renseigne moi sur',
  'informations sur',
  'des infos sur',
  'infos sur',
  'chercher sur',
  'cherche sur',
  'rechercher sur',
  'recherche sur',
  'cherche moi',
  'cherche-moi',
  'trouve moi',
  'trouve-moi',
  'montre moi',
  'montre-moi',
  'je cherche',
  'je voudrais',
  "j'aimerais",
  'il me faut',
  'je veux',
  'recherche',
  'chercher',
  'trouver',
  'cherche',
  'trouve',
  'search for',
  'look for',
  'find me',
  'search',
  'find',
];

const EDGE_WORDS = new Set([
  'un', 'une', 'des', 'du', 'de', 'la', 'le', 'les', "d'", 'l',
  'stp', 'svp', 'please', 'a', 'an', 'the', 'me', 'moi',
  'informations', 'information', 'infos', 'info', 'sur',
  'et', 'puis', 'ensuite', 'then', 'and',
]);

const PLACEHOLDERS = new Set([
  'quelque chose', 'quelquechose', 'un truc', 'truc', 'des trucs',
  "quelqu'un", 'quelque part', 'des choses', 'chose', 'choses',
  'something', 'anything', 'stuff', 'someone',
]);

const NAV_SIGNAL =
  /^(va|vas|aller|ouvre|open|go)\b|\.(com|fr|tn|org|net|gouv)\b/i;

const STEP_CUTS = [
  ' et puis ',
  ' puis ',
  ' ensuite ',
  ' et ensuite ',
  ' apres ',
  ' et apres ',
  ' then ',
  ' and then ',
];

/**
 * Accent/case fold WITHOUT trim — indices must stay aligned with `original`.
 * `normalizeText` trims; using it for cuts turned « PC Gamer et puis » into « PC Game ».
 */
function normalizeIndex(text) {
  return String(text == null ? '' : text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function stripEdgeWords(text) {
  const words = String(text || '').trim().split(/\s+/);
  while (words.length && EDGE_WORDS.has(normalizeText(words[0]))) words.shift();
  while (words.length && EDGE_WORDS.has(normalizeText(words[words.length - 1]))) words.pop();
  return words.join(' ').trim();
}

/**
 * @param {string} text raw user or model text
 * @returns {string|null} extracted term, still a substring of `text` when possible
 */
function extractSearchQuery(text) {
  const original = String(text || '').trim();
  if (!original) return null;

  const lowered = normalizeIndex(original);
  let bestAt = null;
  for (const lead of QUERY_LEAD_INS) {
    const at = lowered.indexOf(lead);
    if (at === -1) continue;
    const end = at + lead.length;
    if (bestAt == null || end > bestAt) bestAt = end;
  }

  if (bestAt == null) {
    if (NAV_SIGNAL.test(lowered) || /^(bonjour|salut|hello)\b/i.test(original)) {
      return null;
    }
  }

  let remainder = bestAt != null ? original.slice(bestAt) : original;
  const remainderLow = normalizeIndex(remainder);
  let earliest = null;
  for (const cut of STEP_CUTS) {
    const at = remainderLow.indexOf(cut);
    if (at !== -1 && (earliest == null || at < earliest)) earliest = at;
  }
  if (earliest != null && earliest > 0) {
    remainder = remainder.slice(0, earliest);
  }

  remainder = stripEdgeWords(remainder);
  if (!remainder) return null;

  const norm = normalizeText(remainder);
  if (PLACEHOLDERS.has(norm)) return null;
  if (remainder.length < 2) return null;
  return remainder;
}

/**
 * Prefer an inner term when the value still reads like a command sentence.
 *
 * @param {string} value candidate query or user answer
 * @param {string} [userGoal] full user goal when known
 * @returns {string|null}
 */
function normalizeSearchQuery(value, userGoal = '') {
  const raw = String(value || '').trim();
  if (!raw) return null;

  const goal = String(userGoal || '').trim();
  const fromValue = extractSearchQuery(raw);
  const fromGoal = goal && goal !== raw ? extractSearchQuery(goal) : null;

  if (fromValue && fromValue !== raw) return fromValue;
  if (goal && normalizeText(raw) === normalizeText(goal) && fromGoal) return fromGoal;
  if (/^(cherch|recherch|trouv|search|find)\b/i.test(normalizeText(raw)) && fromValue) {
    return fromValue;
  }
  return raw;
}

module.exports = {
  extractSearchQuery,
  normalizeSearchQuery,
  QUERY_LEAD_INS,
};
