/**
 * NAVI — "lis-moi le nom du premier produit" -> which result, which field.
 *
 * WHY THIS EXISTS. `NaviContextManager` already keeps `lastResults` (the
 * structured product list from the last search) — nothing read it aloud on
 * request. Scoped deliberately to that structured list rather than to
 * arbitrary page text: the data is already clean, already ranked in the
 * order the user sees on screen, and needs no DOM extraction to trust.
 *
 * A COMMAND, NOT A QUESTION-ANSWERER. This recognises a narrow, specific
 * shape — an ordinal (premier/deuxième/1er/2e…) plus optionally a field
 * (nom/prix/note) — and returns null for anything else, INCLUDING sentences
 * that merely contain the same words in another context ("le prix a
 * augmenté" has no ordinal, so it never matches). False positives here would
 * silently swallow an unrelated message before it reaches the chat model.
 */

const { normalizeText } = require('./textNormalize');

const ORDINAL_WORDS = {
  premier: 0,
  premiere: 0,
  '1er': 0,
  '1ere': 0,
  deuxieme: 1,
  second: 1,
  seconde: 1,
  '2eme': 1,
  '2e': 1,
  troisieme: 2,
  '3eme': 2,
  '3e': 2,
  quatrieme: 3,
  '4eme': 3,
  '4e': 3,
  cinquieme: 4,
  '5eme': 4,
  '5e': 4,
};

const FIELD_WORDS = {
  nom: 'name',
  appelle: 'name',
  titre: 'name',
  prix: 'price',
  coute: 'price',
  tarif: 'price',
  note: 'rating',
  avis: 'rating',
  evaluation: 'rating',
  etoiles: 'rating',
};

const FIELD_LABELS = {
  name: 'nom',
  price: 'prix',
  rating: 'note',
};

// A bare ordinal ("le premier") is not itself a request to read anything —
// it also matches "clique sur le premier", "ouvre le deuxième", which the
// browser agent already handles as a selection, not a read-aloud. One of
// these words must ALSO be present.
const TRIGGER_WORDS = new Set(['lis', 'lire', 'dis', 'quel', 'quelle', 'comment', 'donne']);

/**
 * @param {string} text
 * @returns {{ index: number, field: 'name'|'price'|'rating' } | null}
 */
function parseReadResultsCommand(text) {
  // "lis-moi" / "s'appelle" -> two words, not one that never equals a
  // trigger. normalizeText only strips accents/case, not separators.
  const normalized = normalizeText(text).replace(/[-']/g, ' ');
  if (!normalized) return null;
  const words = normalized.split(/\s+/).filter(Boolean);

  let index = null;
  for (const word of words) {
    if (Object.prototype.hasOwnProperty.call(ORDINAL_WORDS, word)) {
      index = ORDINAL_WORDS[word];
      break;
    }
  }
  if (index === null) return null;

  const hasTrigger = words.some((word) => TRIGGER_WORDS.has(word));
  if (!hasTrigger) return null;

  let field = 'name';
  for (const word of words) {
    if (Object.prototype.hasOwnProperty.call(FIELD_WORDS, word)) {
      field = FIELD_WORDS[word];
      break;
    }
  }

  return { index, field };
}

/** "premier" / "deuxième" / … for a 0-based index, for the spoken reply. */
const ORDINAL_LABELS = ['premier', 'deuxième', 'troisième', 'quatrième', 'cinquième'];

function ordinalLabel(index) {
  return ORDINAL_LABELS[index] || `${index + 1}e`;
}

function fieldLabel(field) {
  return FIELD_LABELS[field] || field;
}

/** `9.9`, `12.5€`, whole numbers unadorned — matches SearchResultsCard's own formatPrice. */
function formatPrice(price) {
  if (price == null || price === '') return null;
  const n = Number(price);
  if (!Number.isFinite(n)) return String(price);
  return `${n.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}€`;
}

/**
 * The spoken/written answer for a parsed command against a results list.
 * @param {{index:number, field:string}} command
 * @param {Array} results
 * @returns {string}
 */
function describeReadResult(command, results) {
  const list = Array.isArray(results) ? results : [];
  const item = list[command.index];
  if (!item) {
    if (list.length === 0) return "Je n'ai pas de résultats à lire pour l'instant.";
    return `Je n'ai que ${list.length} résultat${list.length > 1 ? 's' : ''}.`;
  }

  const raw = item[command.field];
  let value = raw;
  if (command.field === 'price') value = formatPrice(raw);
  else if (command.field === 'rating' && raw != null) value = `${Number(raw).toFixed(1)}/5`;

  if (value == null || value === '') {
    return `Je n'ai pas ${command.field === 'name' ? 'le nom' : `le ${fieldLabel(command.field)}`} du ${ordinalLabel(
      command.index
    )} résultat.`;
  }

  return `Le ${fieldLabel(command.field)} du ${ordinalLabel(command.index)} résultat : ${value}.`;
}

module.exports = {
  parseReadResultsCommand,
  describeReadResult,
  ordinalLabel,
  fieldLabel,
  formatPrice,
};
