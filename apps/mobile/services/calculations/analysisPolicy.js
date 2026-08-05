/**
 * NAVI — when Agent 6 is worth another model call.
 *
 * WHAT IT COST. `/web/analyze` re-ran on every URL change, and on a shop the URL
 * changes when you sort, filter or paginate — the page is the same page. One
 * short boulanger session made six calls, and the server log for it reads:
 *
 *   [gemini_client] cooling down 19.2s after rate limit
 *   [agent6] groq failed: Rate limit reached ... tokens per day (TPD):
 *            Limit 100000, Used 98808
 *   [agent6] provider {'provider': 'mistral'}
 *
 * Agent 6 exhausted the fast tiers, so every OTHER agent — including the
 * planner, which runs once per step — fell through to the slowest one. The user
 * felt it as "why does it take so long", and the cause was an orientation call
 * nobody had asked for.
 *
 * WHAT AGENT 6 IS FOR. Saying what KIND of page this is, so the planner does not
 * mistake a cookie wall for a booking form. That answer does not change when a
 * sort order changes, and it is worth one call per genuinely new page — not one
 * per URL.
 *
 * THREE INDEPENDENT BRAKES, because any one of them alone still leaks:
 * a path test (a filter is not a new page), a cooldown (a redirect chain is not
 * three pages), and a session cap (after a few pages the planner has enough).
 */

/**
 * Just long enough to collapse a redirect chain.
 *
 * DELIBERATELY SHORT. This is not the brake — `same_page` and the session cap
 * are. A longer window suppresses genuine navigation too: at twenty seconds,
 * clicking from a landing page into a category ten seconds later was skipped,
 * and the planner lost the one reading that would have told it what kind of
 * page it had arrived on. Redirects and SPA route changes fire inside a second.
 */
const MIN_INTERVAL_MS = 4000;

/**
 * Most orientation value arrives in the first couple of pages. Past this the
 * planner is working from the element list and the history, and another call
 * buys nothing while costing the whole system its fast tier.
 */
const MAX_PER_SESSION = 4;

/**
 * The part of a URL that says "this is a different page".
 *
 * Non-strings return '' rather than being coerced: `String(42)` is a perfectly
 * good page identity as far as the comparison below is concerned, and a bad
 * value reaching here should stop an analysis, not authorise one.
 */
function pageIdentity(url) {
  if (typeof url !== 'string') return '';
  const text = url.trim();
  if (!text) return '';
  return text.split('#')[0].split('?')[0].replace(/\/+$/, '').toLowerCase();
}

/**
 * Should the agent spend a model call analysing this page?
 *
 * @param {object} state
 * @param {string} state.previousUrl  what was analysed last
 * @param {string} state.nextUrl      where we are now
 * @param {number} state.lastAt       timestamp of the last analysis
 * @param {number} state.count        analyses already made this session
 * @param {number} [state.now]
 * @param {boolean} [state.force]     the caller knows something we do not
 * @returns {{analyse: boolean, reason: string}}
 */
function shouldAnalyse({
  previousUrl = '',
  nextUrl = '',
  lastAt = 0,
  count = 0,
  now = Date.now(),
  force = false,
} = {}) {
  const next = pageIdentity(nextUrl);
  if (!next) return { analyse: false, reason: 'no_url' };

  // The first look at a session is always worth it: it is the one that tells
  // the planner what kind of site it has landed on.
  if (!previousUrl) return { analyse: true, reason: 'first_page' };

  if (force) return { analyse: true, reason: 'forced' };

  if (count >= MAX_PER_SESSION) {
    return { analyse: false, reason: 'session_cap' };
  }

  // A SORT IS NOT A NEW PAGE. `?sort=price_asc`, `?page=2`, `#results` — the
  // page is the same kind of thing it was a moment ago, which is the only
  // question Agent 6 answers.
  if (pageIdentity(previousUrl) === next) {
    return { analyse: false, reason: 'same_page' };
  }

  if (now - lastAt < MIN_INTERVAL_MS) {
    // Redirect chains and SPA route changes fire several times in a second.
    return { analyse: false, reason: 'too_soon' };
  }

  return { analyse: true, reason: 'new_page' };
}

module.exports = {
  shouldAnalyse,
  pageIdentity,
  MIN_INTERVAL_MS,
  MAX_PER_SESSION,
};
