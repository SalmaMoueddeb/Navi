/**
 * NAVI — how long to keep asking a page whether it exists yet.
 *
 * THE AMBIGUITY THIS FILE EXISTS TO RESOLVE. `requestSnapshotJs` is guarded by
 * `window.__navi && window.__navi.snapshot(...)`. Before the WebView has run
 * `injectedJavaScript`, that expression evaluates to nothing and posts NO reply
 * at all — not an error, not an empty snapshot, silence. So from the agent's
 * side, "this page has not finished loading" and "this page will never answer"
 * look exactly alike.
 *
 * The agent used to resolve that ambiguity by navigating, sleeping a flat
 * 1400ms, asking once, and treating silence as fatal. On any real commercial
 * site — redirects, a consent wall, a promo modal — 1400ms is not close to
 * enough, so the agent reliably killed its own session at step 0 before the
 * page it had just opened had appeared.
 *
 * THE SHAPE OF THE FIX. A loaded page answers a snapshot in milliseconds: the
 * DOM walk is synchronous. So the cost of asking again is near zero once the
 * script is there, and the only thing a long single timeout buys is a long wait
 * before the same wrong answer. Many short attempts, one overall budget:
 * fast pages pay nothing, slow pages simply take as long as they take, and only
 * a page that never becomes scriptable spends the whole budget before failing.
 *
 * WHY IT LIVES IN calculations/. `NaviBrowserAgent` imports through the `@/`
 * alias, so a plain `node services/__manual__/*.check.js` cannot load it, and
 * this policy — the one that decides whether a session dies at step 0 — would
 * have no test at all. Same reasoning that put `agentGuards` and `taskRisk`
 * here: the rule goes where it can be asserted.
 */

// One attempt. Must outlast in-page MutationObserver settle (up to 2500ms) plus
// the DOM walk; a page that CAN answer still answers as soon as it is stable.
const READY_ATTEMPT_TIMEOUT_MS = 4500;

// Breath between attempts, so a page loading for several seconds is not asked
// hundreds of times.
const READY_RETRY_MS = 400;

// Total patience. Past this, the page loaded but never became scriptable —
// usually a site that blocks injected scripts, or one still behind a wall it
// will not leave on its own.
const READY_BUDGET_MS = 15000;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Ask for a snapshot until one arrives, or the budget runs out.
 *
 * @param {object}   io
 * @param {Function} io.attempt    async (timeoutMs) => snapshot | null. Resolves
 *                                 null on silence.
 * @param {Function} [io.onWaiting] called once, the first time a page makes us
 *                                 wait — so a slow site reads as loading rather
 *                                 than as the agent having quietly stalled.
 * @param {Function} [io.isStopped] () => boolean. Checked between attempts so a
 *                                 user pressing "reprendre la main" is obeyed
 *                                 during the wait, not after it.
 * @param {Function} [io.isPageDead] () => truthy when the page has already
 *                                 failed to load — an HTTP 4xx/5xx or a network
 *                                 error the host saw. Silence from a page that
 *                                 returned 503 is not ambiguous, and waiting out
 *                                 the full budget for it is 15 seconds spent
 *                                 confirming something already known.
 * @param {Function} [io.sleep]    injectable, so tests need no real timers.
 * @param {Function} [io.now]      injectable, same reason.
 * @returns {Promise<object|null>} the snapshot, or null if it never came.
 */
async function waitForSnapshot({
  attempt,
  onWaiting = null,
  onAttempt = null,
  isStopped = () => false,
  isPageDead = () => false,
  // ANSWERED IS NOT THE SAME AS READY, and only some callers care.
  //
  // The guard above resolves "has the injected script run yet". This resolves a
  // second ambiguity underneath it: a single-page app answers the moment its
  // script is up, with a DOM that is still a bare `<div id="root">`. For the
  // element loop that shell IS the answer — an empty element list is a real
  // observation the planner acts on, and waiting 15 seconds for it would stall
  // every page. For Agent 6 it is not: the server refuses an empty page, and on
  // the fnac.com run that refusal cost one of the four analyses the session
  // gets — plus two pointless retries, since it arrived as a 502.
  //
  // So the caller says what "usable" means for it. Default accepts anything,
  // which is exactly the behaviour every existing caller already had.
  isUsable = null,
  sleep = defaultSleep,
  now = () => Date.now(),
  attemptTimeoutMs = READY_ATTEMPT_TIMEOUT_MS,
  retryMs = READY_RETRY_MS,
  budgetMs = READY_BUDGET_MS,
} = {}) {
  const deadline = now() + budgetMs;
  const startedAt = now();
  let announced = false;
  let attempts = 0;

  while (!isStopped() && now() < deadline) {
    // SILENCE FROM A PAGE THAT RETURNED 503 IS NOT AMBIGUOUS.
    //
    // The whole retry policy above exists because silence usually means "not
    // loaded yet". When the host has already seen the load fail, that reasoning
    // does not apply and the budget buys nothing: in the run that prompted this,
    // a 503 produced ten identical `outcome:"silence"` attempts over 16 seconds
    // before the agent gave up and blamed the script.
    //
    // Checked at the top of each pass rather than once before the loop, because
    // the failure can land mid-wait — the navigation is still in flight when the
    // first attempt goes out.
    const dead = isPageDead();
    if (dead) {
      if (typeof onAttempt === 'function') {
        onAttempt({
          attempts,
          elapsedMs: now() - startedAt,
          outcome: 'page_unavailable',
          error: typeof dead === 'string' ? dead : null,
        });
      }
      return null;
    }

    attempts += 1;
    const snapshot = await attempt(attemptTimeoutMs);

    // A snapshot carrying its own error is a page that DID answer and said it
    // could not read itself. Retrying is still right — that can be a transient
    // mid-navigation DOM — but it is not the silent case.
    // A snapshot that answered but is not yet usable for THIS caller reads as
    // `not_ready`, distinct from silence and from an error: the page is there
    // and talking, it simply has nothing in it yet.
    const answered = !!snapshot && !snapshot.error;
    const usable =
      answered && (typeof isUsable !== 'function' || isUsable(snapshot) === true);
    const outcome = !snapshot
      ? 'silence'
      : snapshot.error
        ? 'error'
        : usable
          ? 'ok'
          : 'not_ready';
    if (typeof onAttempt === 'function') {
      onAttempt({
        attempts,
        elapsedMs: now() - startedAt,
        outcome,
        error: snapshot && snapshot.error ? String(snapshot.error).slice(0, 120) : null,
      });
    }

    if (usable) return snapshot;

    if (!announced && onWaiting) {
      announced = true;
      onWaiting();
    }
    await sleep(retryMs);
  }

  if (typeof onAttempt === 'function') {
    onAttempt({
      attempts,
      elapsedMs: now() - startedAt,
      outcome: 'budget_exhausted',
      error: null,
    });
  }

  return null;
}

module.exports = {
  waitForSnapshot,
  READY_ATTEMPT_TIMEOUT_MS,
  READY_RETRY_MS,
  READY_BUDGET_MS,
};
