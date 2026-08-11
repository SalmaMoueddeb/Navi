/**
 * NAVI — "clique sur le premier lien" is an instruction, never a search term.
 *
 * THE BOULANGER LOG. A follow-up like this reached
 * `NaviBrowserAgent::continueWithUserInput`, which used to authorise the
 * WHOLE sentence as a typeable value unconditionally
 * (`this._authorizeUserValue(trimmed)`) — so that a value the user genuinely
 * needs to provide (answering "que voulez-vous chercher ?") can later be
 * typed into a field. Nothing distinguished that case from an imperative
 * command that names no value at all. Once authorised, the sentence became
 * available to be typed anywhere `search_general`'s provenance check allows
 * an authorised value — and it was, ending up as a literal query string
 * (`?tr=Cliquez sur le premier lien`) after the product it correctly opened
 * was mistaken for having done nothing (see actionEvaluation.js).
 *
 * THE FIX IS NARROW ON PURPOSE. This does not attempt full intent
 * classification — it recognises a small, closed set of French action verbs
 * at the START of a sentence, the shape an imperative command actually has.
 * A false negative (a real instruction not recognised as one) costs nothing:
 * behaviour stays exactly what it was before this file existed. A false
 * positive would be worse — refusing to authorise a value the user meant to
 * provide — so the verb list stays short and unambiguous rather than
 * generous.
 */

const { normalizeText } = require('./textNormalize');

// Verb at the START of the sentence, imperative mood, French. Not "aller"/
// "va" — those already mean "navigate to a site" elsewhere in this codebase
// (see agent5.py::NAVIGATION_WORDS) and belong to a different decision.
const CLICK_VERBS = /^(clique|cliquez|clic|appuie|appuyez|selectionne|selectionnez|choisis|choisissez|ouvre|ouvrez)\b/;
const SCROLL_VERBS = /^(defile|defilez|scroll|descends|descend|descendez|monte|montez)\b/;
const BACK_VERBS = /^(reviens|revenez|retourne|retournez|recule|reculez)\b/;

/**
 * @param {string} text
 * @returns {'click'|'scroll'|'back'|null}
 */
function detectImperativeCommand(text) {
  const trimmed = normalizeText(text);
  if (!trimmed) return null;

  if (CLICK_VERBS.test(trimmed)) return 'click';
  if (SCROLL_VERBS.test(trimmed)) return 'scroll';
  if (BACK_VERBS.test(trimmed)) return 'back';
  return null;
}

module.exports = { detectImperativeCommand };
