/**
 * NAVI — clicking the cookie banner so the user does not have to.
 *
 * WHY THE AGENT MUST DO THIS ITSELF. A consent dialog is a full-screen overlay
 * on a large share of European sites. Until it is gone:
 *
 *   - the page underneath is unusable, so every planned action fails;
 *   - `elementFromPoint` reports the real controls as `covered` (see the click
 *     guard), which is correct and useless;
 *   - the loop reads the stillness as a stall and hands back « Navi n'avance
 *     plus » — true, and no help at all.
 *
 * WHY IT DOES NOT GO THROUGH THE PLANNER. Asking a model "should I accept the
 * cookies?" spends a round trip, a step of the budget and a slice of the rate
 * limit on a question with one sensible answer. This is a rule, so it is written
 * as one — and a deterministic click also cannot be talked out of it by a page.
 *
 * THIS IS A CONSENT DECISION MADE ON SOMEONE'S BEHALF, and worth naming as such
 * rather than burying: Navi accepts cookies so the user can get on with what
 * they asked for. It is the choice most people make by reflex and it is
 * reversible in the site's own settings — but it IS a choice, and if you would
 * rather Navi refused or asked, this is the one function to change.
 *
 * WHAT IT WILL NOT CLICK. Anything that is not plainly an accept control:
 * "Paramétrer", "Personnaliser", "En savoir plus", "Refuser". Those lead into a
 * settings flow the agent has no business navigating, and a wrong click there
 * changes the user's privacy settings rather than dismissing a dialog.
 */

const { normalizeText } = require('./textNormalize');

// Written without accents: matched against `normalizeText` output, which strips
// them. An accented pattern here would be silently dead code.
const ACCEPT_PATTERNS = [
  /^tout accepter$/,
  /^accepter tout$/,
  /^j'accepte$/,
  /^accepter$/,
  /^accepter (et fermer|les cookies|tous les cookies)$/,
  /^tout autoriser$/,
  /^ok, tout accepter$/,
  /^accept all( cookies)?$/,
  /^allow all( cookies)?$/,
  /^i accept$/,
  /^accept( cookies)?$/,
  /^agree$/,
  /^got it$/,
  /^continuer$/,
  /^btnall-on$/,
];

/**
 * Controls that must never be clicked by this rule.
 *
 * Checked BEFORE the accept patterns, because « Refuser tout » and « Tout
 * accepter » differ by one word and the cost of confusing them is asymmetric:
 * one dismisses a dialog, the other walks into a settings flow — or silently
 * changes what the user has agreed to.
 */
const NEVER_PATTERNS = [
  /parametr/,      // paramétrer, paramètres
  /personnalis/,   // personnaliser
  /gerer|manage/,  // gérer mes choix
  /refus|reject|decline/,
  /en savoir plus|learn more|more info/,
  /politique|policy|privacy/,
  /options|preferences|settings|choix/,
];

/** Is this element plausibly part of a consent dialog rather than the page? */
function looksLikeConsentContext(element) {
  const haystack = normalizeText(
    [element.label, element.name, element.id, element.role, element.tag]
      .filter(Boolean)
      .join(' ')
  );
  return /cookie|consent|rgpd|gdpr|tarteaucitron|didomi|axeptio|onetrust|privacy|btnall/.test(
    haystack
  );
}

/**
 * The accept button on this page, or null.
 *
 * @param {Array} elements snapshot elements
 * @returns {{ref: string, label: string} | null}
 */
function findConsentButton(elements = []) {
  const candidates = (Array.isArray(elements) ? elements : []).filter(
    (element) => element && !element.disabled && element.ref != null
  );

  // Two passes. An element whose own text names cookies is a confident match at
  // any wording; a bare "Accepter" is only trusted when the exact phrase is one
  // of the known ones, because "Accepter" alone also appears on terms-of-sale
  // and newsletter dialogs.
  let fallback = null;

  for (const element of candidates) {
    const label = normalizeText(element.label || '');
    const idNorm = normalizeText(element.id || element.name || '');

    if (NEVER_PATTERNS.some((pattern) => pattern.test(label) || pattern.test(idNorm))) {
      continue;
    }

    // CMP ids (e.g. Didomi btnAll-on) — match even when visible label is empty.
    if (idNorm === 'btnall-on' || idNorm.includes('btnall-on')) {
      return { ref: String(element.ref), label: element.label || element.id || 'btnAll-on' };
    }

    if (!label || label.length > 40) continue;

    const isAccept = ACCEPT_PATTERNS.some((pattern) => pattern.test(label));
    if (!isAccept) continue;

    if (looksLikeConsentContext(element)) {
      return { ref: String(element.ref), label: element.label || '' };
    }
    if (!fallback) fallback = { ref: String(element.ref), label: element.label || '' };
  }

  return fallback;
}

/** Snapshot empty enough that a CMP iframe is likely hiding the real UI. */
function isSparseForConsent(elements = [], threshold = 4) {
  const list = Array.isArray(elements) ? elements : [];
  return list.length <= threshold;
}

module.exports = {
  findConsentButton,
  isSparseForConsent,
  ACCEPT_PATTERNS,
  NEVER_PATTERNS,
};
