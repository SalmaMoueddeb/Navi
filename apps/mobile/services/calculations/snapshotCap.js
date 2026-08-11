/**
 * Cap the element list sent to `/browser/plan`, worst dropped first.
 *
 * THE RUN THIS WAS REWRITTEN FOR. On boulanger.com the agent scrolled once,
 * which pushed the header search field out of the viewport. The old rule was
 * "in-viewport elements first, then the rest, truncate" — so the one control a
 * search task cannot proceed without was demoted to the tail of eighty
 * elements, and the planner reported:
 *
 *   plan {"type":"ask","why":"Le champ de recherche n'est pas visible dans les
 *         éléments interactifs listés."}
 *
 * about a page whose search box was at the top the whole time.
 *
 * WHY A SCORE AND NOT TIERS. Visibility is one signal among several and it is
 * not the strongest: a search input that scrolled away is still the thing to
 * use, while a visible footer link never is. Ranking lets those trade off
 * instead of one overriding the other.
 *
 * (The server truncates too. Keep `MAX_ELEMENTS_IN_PROMPT` in
 * `browser_planner.py` >= `MAX_ELEMENTS_TO_SEND` here, or this ranking is
 * silently re-truncated at a lower limit — which is what it used to be.)
 */

const MAX_ELEMENTS_TO_SEND = 100;

/**
 * @param {Array<object>|null|undefined} elements
 * @param {number} [limit]
 * @returns {Array<object>}
 */
/** A control the task probably depends on, wherever it currently sits. */
const SEARCH_RE = /recherch|search|chercher|query|\bq\b/i;

/** Sticky Boulanger filter sheet CTA — must survive the plan cap. */
const APPLY_FILTER_RE =
  /\b(afficher|voir)\s+(les?\s+)?\d+\s+r[eé]sultats?\b|\bappliquer\b|\bapply\b|\bshow\s+\d+\s+results?\b/i;

/** Facet accordion titles (Marque / Trier) and checkbox rows — keep for filter follow-ups. */
const FACET_FACET_RE = /^\s*(marque|brand|trier\s+par)\s*$/i;
const FACET_OPTION_ROLE = /^(checkbox|radio|option)$/i;

/** Page furniture: real links that are never the answer to a task. */
const CHROME_RE =
  /cookie|mentions? l[ée]gale|privacy|conditions? d|newsletter|plan du site|accessibilit/i;

function textOf(el) {
  return `${el.label || ''} ${el.placeholder || ''} ${el.name || ''} ${el.role || ''} ${el.className || ''}`.trim();
}

/**
 * How much this element deserves its place in the prompt. Higher survives.
 *
 * @param {object} el
 * @returns {number}
 */
function elementPlanScore(el) {
  if (!el || typeof el !== 'object') return -100;
  let score = 0;
  const text = textOf(el);
  const tag = String(el.tag || '').toLowerCase();
  const cls = String(el.className || '');

  // A search box is the one control whose absence stops a search task dead, so
  // it outranks visibility rather than competing with it.
  if (el.type === 'search' || el.role === 'searchbox') score += 60;
  else if (SEARCH_RE.test(text)) score += 45;

  // Boulanger sticky « Afficher les N résultats » — without it the filter sheet
  // never commits; must outrank ordinary viewport chrome.
  if (APPLY_FILTER_RE.test(text) || /facets-popin__btn-search/.test(cls)) {
    score += 55;
  }
  if (tag === 'bl-button' && APPLY_FILTER_RE.test(text)) score += 10;

  // Facet sheet: Marque / Trier par openers and checkbox options.
  const labelOnly = String(el.label || el.name || '').trim();
  if (FACET_FACET_RE.test(labelOnly) || (String(el.tag || '').toLowerCase() === 'summary' && /marque|trier/i.test(labelOnly))) {
    score += 40;
  }
  if (FACET_OPTION_ROLE.test(String(el.role || '')) && labelOnly.length > 0 && labelOnly.length < 40) {
    score += 25;
  }

  // Fields and buttons are how a page is operated; links are how it is read.
  if (el.tag === 'input' || el.tag === 'textarea' || el.tag === 'select') score += 25;
  if (el.tag === 'button' || el.type === 'submit') score += 20;
  if (el.customHost) score += 20;

  // Still the strongest signal among ordinary elements — just no longer the
  // only one.
  if (el.inViewport) score += 30;

  if (el.disabled) score -= 15;
  if (CHROME_RE.test(text)) score -= 40;
  if (!text && el.tag === 'a') score -= 10;

  return score;
}

/**
 * Every element, best first. Stable: equal scores keep page order, which is the
 * only ordering a site itself gives us.
 */
function rankElementsForPlan(elements) {
  const list = Array.isArray(elements) ? elements : [];
  return list
    .map((el, index) => ({ el, index, score: elementPlanScore(el) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.el);
}

/**
 * @param {Array<object>|null|undefined} elements
 * @param {number} [limit]
 * @returns {Array<object>}
 */
function capElementsForPlan(elements, limit = MAX_ELEMENTS_TO_SEND) {
  const list = Array.isArray(elements) ? elements : [];
  if (list.length <= limit) return list;
  return rankElementsForPlan(list).slice(0, limit);
}

module.exports = {
  capElementsForPlan,
  rankElementsForPlan,
  elementPlanScore,
  MAX_ELEMENTS_TO_SEND,
};
