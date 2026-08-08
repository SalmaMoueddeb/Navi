/**
 * NAVI — local shopping steps that must not wait on the planner.
 *
 * WHY THIS EXISTS. On Boulanger (and similar shops) the planner often:
 *   - invents a stale ref → "Cette page a changé. Où cliquer ?"
 *   - highlights a price *filter* input instead of sorting by cheapest
 *   - fails entirely → "joindre son planificateur"
 *
 * When the user already said what to search (`parameters.query`) or asked for
 * the cheapest results, those steps are rule-shaped: find the search box /
 * "prix croissant" control and act. Skipping a round-trip is faster and more
 * reliable than asking the user to repeat "aspirateur".
 *
 * BINDINGS WIN. On directory sites (med.tn) fieldBinding may map `query` to a
 * specialty field while findSearchField prefers a header searchbox — typing the
 * wrong box triggers wrong_field forever. Prefer boundRef when present.
 */

const { normalizeIdentifier } = require('./textNormalize');
const { boundRefForValue } = require('./fieldBinding');

/** Labels that mean "type a search here". */
const SEARCH_FIELD_RE =
  /\b(recherche|rechercher|search|chercher| mot.?cle|keyword|que recherchez)\b/;

/** Buttons that launch a search. */
const SEARCH_SUBMIT_RE =
  /\b(rechercher|search|chercher|lancer|valider|trouver|voir les resultats)\b/;

/** Sort / "cheapest first" controls — NOT min/max price filter boxes. */
const CHEAPEST_SORT_RE =
  /\b(prix\s*croissant|croissant|moins\s*cher|moins\s*couteux|lowest\s*price|price\s*asc|tri.*prix|sort.*price|croissant.*prix)\b/;

/** Facet / filter boxes we must not treat as the main search field. */
const FACET_RE = /filtr|facet|\btri\b|\bsort\b|\bmin\b|\bmax\b|slider|budget|fourchette/;

const SHOPPING_TASKS = new Set([
  'buy_product',
  'buy_backpack',
  'compare_prices',
  'add_to_cart',
]);

const DIRECTORY_TASKS = new Set(['search_professional', 'search_general']);

/**
 * User asked for cheapest / least expensive results (typos included).
 * "couteaux" is a common autocorrect of "coûteux".
 */
function detectCheapestIntent(text) {
  const n = normalizeIdentifier(text);
  if (!n) return false;
  return (
    /\bmoins\s*(cher|couteux|couteaux|cheres|chers)\b/.test(n) ||
    /\b(les\s*)?(moins\s*chers?|moins\s*couteux|moins\s*couteaux)\b/.test(n) ||
    /\bprix\s*croissant\b/.test(n) ||
    /\bcheapest\b|\blowest\s*price\b/.test(n) ||
    /\btri(er)?\s*(par\s*)?prix\b/.test(n)
  );
}

function elementText(element) {
  return normalizeIdentifier(
    [element?.label, element?.name, element?.placeholder, element?.ariaLabel]
      .filter(Boolean)
      .join(' ')
  );
}

function isFacetControl(element) {
  return FACET_RE.test(elementText(element));
}

function findSearchField(elements = []) {
  const list = Array.isArray(elements) ? elements : [];
  let best = null;
  let bestScore = 0;

  for (const el of list) {
    if (!el || el.disabled || el.sensitive) continue;
    const tag = String(el.tag || '').toLowerCase();
    const type = String(el.type || '').toLowerCase();
    const role = String(el.role || '').toLowerCase();
    const text = elementText(el);

    if (isFacetControl(el) && !SEARCH_FIELD_RE.test(text)) continue;

    let score = 0;
    if (role === 'searchbox') score += 5;
    if (type === 'search') score += 4;
    if (SEARCH_FIELD_RE.test(text)) score += 3;
    if (tag === 'input' && (type === 'text' || type === '' || type === 'search')) {
      score += 1;
    }
    if (role === 'combobox' && SEARCH_FIELD_RE.test(text)) score += 2;
    // Closed-shadow search widgets (e.g. boulanger bl-search) stamped as hosts.
    if (el.customHost || tag === 'bl-search') score += 5;
    if (tag.indexOf('search') !== -1 || /\bsearch\b/.test(String(el.id || '').toLowerCase())) {
      score += 3;
    }
    // Prefer empty / not-yet-filled search boxes.
    if (el.filled) score -= 2;

    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }

  return bestScore >= 3 ? best : null;
}

function findSearchSubmit(elements = [], nearRef = null) {
  const list = Array.isArray(elements) ? elements : [];
  let best = null;
  let bestScore = 0;

  for (const el of list) {
    if (!el || el.disabled) continue;
    const tag = String(el.tag || '').toLowerCase();
    const type = String(el.type || '').toLowerCase();
    const text = elementText(el);
    let score = 0;

    if (type === 'submit') score += 3;
    if (SEARCH_SUBMIT_RE.test(text)) score += 4;
    if (tag === 'button' && SEARCH_SUBMIT_RE.test(text)) score += 2;
    if (nearRef != null && String(el.ref) === String(nearRef)) score -= 5;

    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }

  return bestScore >= 3 ? best : null;
}

function findCheapestSortControl(elements = []) {
  const list = Array.isArray(elements) ? elements : [];
  let best = null;
  let bestScore = 0;

  for (const el of list) {
    if (!el || el.disabled) continue;
    const text = elementText(el);
    if (!text) continue;

    // Prefer clickable sort options over number inputs labelled "prix".
    const tag = String(el.tag || '').toLowerCase();
    const type = String(el.type || '').toLowerCase();
    if (tag === 'input' && (type === 'number' || type === 'range' || type === 'text')) {
      // Empty price filter boxes are the Boulanger failure mode — skip them.
      if (!CHEAPEST_SORT_RE.test(text)) continue;
    }

    let score = 0;
    if (CHEAPEST_SORT_RE.test(text)) score += 5;
    if (/\bprix\b/.test(text) && /\bcroissant\b/.test(text)) score += 4;
    if (/\bmoins\s*cher\b/.test(text)) score += 4;
    if (tag === 'a' || tag === 'button' || el.role === 'option' || el.role === 'menuitem') {
      score += 1;
    }
    // Penalize filter/facet chrome that is not clearly a sort option.
    if (isFacetControl(el) && score < 5) score -= 2;

    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }

  return bestScore >= 4 ? best : null;
}

function historyHasTypeQuery(history, query) {
  // History never stores the characters (privacy) — only length + ok.
  const len = String(query || '').length;
  if (!len) return false;
  return (history || []).some(
    (step) =>
      step &&
      step.type === 'type' &&
      step.ok !== false &&
      step.blocked == null &&
      step.textLength === len
  );
}

function historyHasSearchSubmit(history) {
  return (history || []).some(
    (step) =>
      step &&
      (step.type === 'submit' || step.type === 'click') &&
      step.ok !== false &&
      step.blocked == null &&
      step.source === 'shopping_heuristic'
  );
}

function elementByRef(elements, ref) {
  if (ref == null) return null;
  const key = String(ref);
  return (elements || []).find((el) => el && String(el.ref) === key) || null;
}

/**
 * One shopping action the device can take without calling the planner, or null.
 *
 * @returns {object|null} action shaped like a planner action
 */
function suggestShoppingAction({
  elements = [],
  parameters = {},
  userInput = null,
  history = [],
  steps = 0,
  queryTyped = false,
  searchSubmitted = false,
  bindings = [],
  taskDescription = null,
  disabled = false,
} = {}) {
  if (disabled) return null;

  const query =
    (typeof parameters.query === 'string' && parameters.query.trim()) ||
    (typeof parameters.produit === 'string' && parameters.produit.trim()) ||
    '';

  const wantCheapest =
    detectCheapestIntent(userInput || '') ||
    detectCheapestIntent(parameters.tri || '') ||
    detectCheapestIntent(parameters.sort || '');

  const task = String(taskDescription || '');
  const shoppingShaped =
    SHOPPING_TASKS.has(task) ||
    !!(typeof parameters.produit === 'string' && parameters.produit.trim());
  const directoryShaped = DIRECTORY_TASKS.has(task);

  // 1) Cheapest / sort — after a search is underway or when the user just asked.
  if (wantCheapest) {
    const sortControl = findCheapestSortControl(elements);
    if (sortControl) {
      return {
        type: 'click',
        ref: String(sortControl.ref),
        why: 'Trier du moins cher au plus cher',
        confidence: 0.85,
        source: 'shopping_heuristic',
      };
    }
  }

  // 2) Search bootstrap — type the authorised query, then submit.
  //
  // Directory tasks (Wikipedia, search_general, search_professional) keep an
  // empty header searchbox on result/article pages; device-side re-bootstrap
  // would send the user back to search. So they never TYPE here.
  //
  // THEY MAY STILL SUBMIT, and that distinction is the fnac.com fix. That run
  // arrived as `search_general` — a shop, classified as a directory — so this
  // returned null outright and left the whole flow to the planner, which then
  // proposed `type` into an already-filled box four times running, each time
  // claiming a value it is never shown was wrong.
  //
  // What separates the two cases is not the task name, it is the page in front
  // of us: Wikipedia's header box on an article is EMPTY, and fnac's is FILLED
  // with the query the agent just typed. `field.filled` is that observation, so
  // the guard below keys on it rather than on how Agent 5 labelled the request.
  const typeBootstrapAllowed = !(directoryShaped && !shoppingShaped);

  if (query && steps < 6 && !searchSubmitted) {
    const boundRef = boundRefForValue(bindings, query);

    let field = null;
    if (boundRef) {
      field = elementByRef(elements, boundRef);
    }
    if (!field) {
      field = findSearchField(elements);
    }
    // If binding exists but points elsewhere than findSearchField, keep binding.
    if (boundRef && field && String(field.ref) !== String(boundRef)) {
      const boundEl = elementByRef(elements, boundRef);
      if (boundEl) field = boundEl;
    }

    const alreadyTyped =
      queryTyped || historyHasTypeQuery(history, query) || !!(field && field.filled);

    if (field && !alreadyTyped) {
      if (!typeBootstrapAllowed) return null;
      return {
        type: 'type',
        ref: String(field.ref),
        text: query,
        why: `Rechercher « ${query} »`,
        confidence: 0.9,
        source: 'shopping_heuristic',
      };
    }

    // A directory task may only submit a box that is filled RIGHT NOW. On a
    // Wikipedia article the header box is empty and `alreadyTyped` is true only
    // because the history remembers the original search — submitting there would
    // re-run it. `field.filled` is what tells the two apart.
    if (field && alreadyTyped && !typeBootstrapAllowed && !field.filled) {
      return null;
    }

    if (field && alreadyTyped) {
      const submit = findSearchSubmit(elements, field.ref);
      if (submit) {
        return {
          type: 'click',
          ref: String(submit.ref),
          why: 'Lancer la recherche',
          confidence: 0.88,
          source: 'shopping_heuristic',
        };
      }
      return {
        type: 'submit',
        ref: String(field.ref),
        why: 'Lancer la recherche',
        confidence: 0.8,
        source: 'shopping_heuristic',
      };
    }
  }

  return null;
}

/**
 * Soften follow-up typos so "moins couteaux" still means cheapest.
 */
function normalizeShoppingFollowUp(text) {
  let out = String(text || '').trim();
  if (!out) return out;
  out = out.replace(/\bcouteaux\b/gi, 'coûteux');
  out = out.replace(/\bcouteux\b/gi, 'coûteux');
  return out;
}

/**
 * Whether a successful action means "search was launched" — planner or heuristic.
 * Used so Wikipedia/directory sessions do not re-bootstrap after a result opens.
 */
function marksSearchSubmitted(action, result, snapshot = null) {
  if (!result?.ok || !action) return false;
  if (action.type === 'submit') return true;
  if (action.type !== 'click') return false;
  const why = String(action.why || '');
  if (/lancer la recherche|soumettre|submit|rechercher|search/i.test(why)) return true;
  const target = (snapshot?.elements || []).find(
    (el) => String(el?.ref) === String(action.ref)
  );
  if (!target) return false;
  const haystack = `${target.label || ''} ${target.name || ''} ${target.type || ''}`;
  return /recherch|search\b|lancer\s+la\s+recherche/i.test(haystack) || target.type === 'submit';
}

/**
 * Shared search-progress signal for the agent loop and sub-goal tracker.
 */
function markSearchProgress(action, result, snapshot = null) {
  return marksSearchSubmitted(action, result, snapshot);
}

module.exports = {
  detectCheapestIntent,
  findSearchField,
  findSearchSubmit,
  findCheapestSortControl,
  suggestShoppingAction,
  normalizeShoppingFollowUp,
  isFacetControl,
  marksSearchSubmitted,
  markSearchProgress,
};
