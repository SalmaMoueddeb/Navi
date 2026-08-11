/**
 * NAVI — which of the user's steps are actually finished.
 *
 * WHY THE PLANNER DOES NOT DECIDE THIS. The planner returns `sub_goal: n` to say
 * which step it thinks it is on, and that number is a HINT, nothing more. "Have
 * I finished?" is exactly the question a model that has lost the plot answers
 * wrongly, and the failure is self-reinforcing: a step wrongly marked done is
 * skipped forever, a step wrongly left open is repeated forever. The run that
 * prompted this work was the second kind — six steps re-running one search.
 *
 * FOUR WAYS THE PLANNER'S TAG WOULD LIE, all of them ordinary:
 *
 *   - the model omits `sub_goal` entirely;
 *   - `suggestShoppingAction` produces actions locally, with no tag at all;
 *   - a search submit changes the URL (`impact: major`) while the click that
 *     opens a result is never tagged;
 *   - dismissing a cookie banner is `impact: major` for a completely unrelated
 *     reason.
 *
 * So completion is decided HERE, from things that can be observed: where the
 * page went, what Agent 6 says it is, and what the history says was done.
 *
 * TWO RULES THAT ARE NOT OBVIOUS AND MATTER MOST:
 *
 *   ORDER IS THE USER'S. A step cannot complete before the one in front of it.
 *   Landing on an article by luck does not mean the search was performed —
 *   and if it did, the agent would skip the search the user asked for.
 *
 *   DONE IS FOREVER. Navigating back to a results page must not re-open
 *   `search`. Without this the agent oscillates: open a result, go back, decide
 *   the search is unfinished, search again. That is the original bug with extra
 *   steps.
 *
 * PURE, so it can be checked without a device — see
 * `services/__manual__/subGoalProgress.check.js`.
 */

/** Query strings and fragments differ across a search without the page changing. */
function pagePath(url) {
  const text = String(url || '');
  if (!text) return '';
  const withoutFragment = text.split('#')[0];
  return withoutFragment.split('?')[0].replace(/\/+$/, '').toLowerCase();
}

function queryPart(url) {
  const text = String(url || '');
  const index = text.indexOf('?');
  return index === -1 ? '' : text.slice(index + 1).split('#')[0];
}

function sameOrigin(url, site) {
  const host = String(url || '')
    .replace(/^[a-z]+:\/\//i, '')
    .split('/')[0]
    .toLowerCase();
  const want = String(site || '')
    .replace(/^[a-z]+:\/\//i, '')
    .split('/')[0]
    .toLowerCase();
  if (!host || !want) return false;
  const bare = (value) => value.replace(/^www\./, '');
  return bare(host) === bare(want) || bare(host).endsWith(`.${bare(want)}`);
}

/** A URL that is a search / results page rather than a piece of content. */
const SEARCH_URL_RE =
  /[?&](q|query|search|s|k|text|recherche|search_query)=|\/search\/result|\/searchresult|\/search|\/recherche|special:search|\/results\b|resultlist\.aspx/i;

function looksLikeSearchUrl(url) {
  return SEARCH_URL_RE.test(String(url || ''));
}

const { marksSearchSubmitted } = require('./shoppingHeuristics');

/**
 * Did the history successfully submit a search?
 *
 * Requires an explicit submit or a click on a search control — not any click
 * after typing, which falsely completed search on pages that already had query
 * params in the URL.
 */
function searchWasSubmitted(history) {
  const entries = Array.isArray(history) ? history : [];
  for (const entry of entries) {
    if (!entry || entry.ok !== true) continue;
    if (entry.type === 'submit' || entry.searchSubmit === true) return true;
  }
  return false;
}

/**
 * Does the search term show up where we landed?
 *
 * Compares loosely on purpose: a URL carries `PC+gamer` or `pc%20gamer`, a title
 * carries « Résultats pour PC gamer ». Punctuation and case are noise here, and
 * a term that survives a round trip through a query string is the same term.
 *
 * A single word of a multi-word term is enough — sites truncate, correct and
 * re-order what they were given, and demanding the whole phrase would call a
 * successful search a failure.
 */
function mentionsTerm(term, url, title) {
  const flatten = (value) =>
    decodeURIComponent(String(value || '').replace(/\+/g, ' '))
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ');

  let haystack;
  try {
    haystack = `${flatten(url)} ${flatten(title)}`;
  } catch {
    // A malformed percent-escape throws in decodeURIComponent.
    haystack = `${String(url || '')} ${String(title || '')}`.toLowerCase();
  }

  const words = flatten(term).split(' ').filter((word) => word.length >= 3);
  if (!words.length) return true;
  return words.some((word) => haystack.includes(word));
}

/** Agent 6's reading of the page, when there is one. */
function pageState(analysis) {
  const progress = analysis && analysis.goal_progress;
  if (!progress || typeof progress !== 'object') return null;
  const state = String(progress.page_state || '').trim();
  return state || null;
}

/**
 * Is this one step finished?
 *
 * Returns a boolean, and NEVER `true` on a guess: when the evidence a rule
 * wants is missing (Agent 6 timed out, no URL), the rule degrades to the
 * weakest observation it can still make — the URL test — rather than to `true`.
 * A step wrongly marked done is skipped for the rest of the run.
 */
function isStepComplete(goal, context) {
  const {
    beforeUrl = '',
    afterUrl = '',
    targetSite = '',
    analysis = null,
    history = [],
    snapshot = null,
  } = context || {};

  const state = pageState(analysis);
  const submitted = searchWasSubmitted(history);

  switch (goal.action) {
    case 'navigate':
      // Arriving is the whole step.
      return sameOrigin(afterUrl, targetSite);

    case 'search': {
      if (!submitted) return false;
      if (looksLikeSearchUrl(afterUrl)) return true;
      const pathMoved = pagePath(beforeUrl) !== pagePath(afterUrl);
      const queryMoved = queryPart(beforeUrl) !== queryPart(afterUrl);
      const moved = pathMoved || queryMoved;
      if (state) return state === 'results' || state === 'article';
      // SPA results (YouTube, etc.): DOM refills heavily without a URL change.
      const beforeCount = Number(context.beforeElementCount);
      const afterCount = Number(context.afterElementCount);
      if (
        Number.isFinite(beforeCount) &&
        Number.isFinite(afterCount) &&
        afterCount - beforeCount >= 10
      ) {
        return true;
      }
      // THE PAGE MOVED — BUT DID IT MOVE TO THE SEARCH?
      //
      // `moved` alone marked a search done on fnac.com's store locator: the
      // agent had clicked « Trouver mon magasin » (the labelled neighbour of an
      // icon-only search box), typed "PC gamer" into the postcode field, and the
      // URL had certainly changed. Both sub-goals completed and Navi announced
      // « j'ai terminé ce que vous avez demandé » from that page.
      //
      // On a real search the term is at the destination —
      // `…?Search=PC+gamer`, or « Résultats pour PC gamer » in the title. On a
      // wrong turn it is nowhere. That is the narrow fact that separates them,
      // and it costs nothing to check.
      //
      // A goal with no `what` keeps the old behaviour: there is no term to look
      // for, so movement after a submit is the best evidence available.
      const term = String(goal.what || '').trim();
      if (!term) return !!moved;
      return !!moved && mentionsTerm(term, afterUrl, context.afterTitle);
    }

    case 'open_result': {
      // Only meaningful once there were results to open. The ordering guard in
      // `updateSubGoals` enforces that too; repeated here because this function
      // is also used to answer "is this one step done?" on its own.
      if (!submitted) return false;
      if (state) return state === 'article' || state === 'form';
      // No Agent 6: we left the results page for something that is not another
      // search. That is what opening a result looks like from the outside.
      return !!afterUrl && !looksLikeSearchUrl(afterUrl) && !!beforeUrl && pagePath(beforeUrl) !== pagePath(afterUrl);
    }

    case 'filter':
    case 'sort': {
      // Being on a results page is NOT enough — that used to mark filter/sort
      // done the instant search landed, so « filtrer selon le prix » never ran.
      // A query-string change only counts once we were ALREADY on results
      // (sort params), not the navigate from home → SearchResult.
      if (
        looksLikeSearchUrl(beforeUrl) &&
        queryPart(beforeUrl) !== queryPart(afterUrl)
      ) {
        return true;
      }
      // THE BOULANGER CASE. A brand checkbox or sort radio that filters the
      // page IN PLACE — no navigation, same element count — moves nothing
      // this switch could see except the "Afficher les N résultats" counter
      // itself. `resultCountChanged` (computed device-side by
      // `actionEvaluation.js::detectChanges`, threaded through from
      // `_updateGoalProgress`) is the one signal that actually witnessed the
      // filter take effect; trust it before falling back to the weaker,
      // site-specific heuristics below.
      if (context.resultCountChanged) {
        return true;
      }
      const before = Number(context.beforeElementCount);
      const after = Number(context.afterElementCount);
      if (
        looksLikeSearchUrl(afterUrl) &&
        Number.isFinite(before) &&
        Number.isFinite(after) &&
        Math.abs(after - before) >= 3
      ) {
        return true;
      }
      const hist = context.history || [];
      const sortClick = hist.some(
        (step) =>
          step &&
          step.ok !== false &&
          step.type === 'click' &&
          /prix\s*croissant|prix\s*decroissant|moins\s*cher|plus\s*cher|trier du |choisir la marque|filtre marque|ouvrir le filtre marque/i.test(
            String(step.why || '')
          )
      );
      return !!sortClick;
    }

    case 'fill': {
      // A field that now holds something it did not hold before.
      const filled = (snapshot?.elements || []).filter((element) => element.filled).length;
      return filled > 0;
    }

    case 'read':
      // Reading is done when there is something to read.
      return state === 'article' || state === 'results';

    default:
      return false;
  }
}

/**
 * The step list, updated from what the page did.
 *
 * @param {Array<object>} subGoals
 * @param {object} context see `isStepComplete`
 * @returns {{subGoals: Array<object>, changed: boolean, current: object|null}}
 */
function updateSubGoals(subGoals, context) {
  const list = Array.isArray(subGoals) ? subGoals : [];
  if (list.length === 0) {
    return { subGoals: list, changed: false, current: null };
  }

  let changed = false;
  const next = [];

  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;

    // `done` is always a boolean on the way out, whatever came in. The planner
    // renders `[FAIT]` off it and `allComplete` reduces over it; an `undefined`
    // read as falsy by one caller and rendered as "undefined" by another is the
    // kind of difference that only shows up in a prompt nobody looks at.
    const goal = { ...raw, done: raw.done === true };

    // DONE IS FOREVER. Re-evaluating a finished step is how the agent
    // oscillates: open a result, go back, decide the search is unfinished,
    // search again.
    if (goal.done) {
      next.push(goal);
      continue;
    }

    // ORDER IS THE USER'S. Everything before this must be finished first —
    // otherwise arriving on an article by accident would retire the search the
    // user actually asked for.
    const earlierUnfinished = next.some((earlier) => !earlier.done);
    if (earlierUnfinished) {
      next.push(goal);
      continue;
    }

    if (isStepComplete(goal, context)) {
      next.push({ ...goal, done: true });
      changed = true;
    } else {
      next.push(goal);
    }
  }

  return {
    subGoals: next,
    changed,
    current: next.find((goal) => !goal.done) || null,
  };
}

/** Everything the user asked for is finished. */
function allComplete(subGoals) {
  const list = Array.isArray(subGoals) ? subGoals : [];
  return list.length > 0 && list.every((goal) => goal && goal.done);
}

/** The step the agent should be working on, or null when there are none left. */
function currentSubGoal(subGoals) {
  const list = Array.isArray(subGoals) ? subGoals : [];
  return list.find((goal) => goal && !goal.done) || null;
}

module.exports = {
  updateSubGoals,
  isStepComplete,
  allComplete,
  currentSubGoal,
  searchWasSubmitted,
  looksLikeSearchUrl,
  sameOrigin,
  pagePath,
};
