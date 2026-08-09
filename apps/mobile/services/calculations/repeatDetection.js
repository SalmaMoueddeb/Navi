/**
 * NAVI — "am I doing the same thing again?", as a pure question.
 *
 * WHY THIS IS SEPARATE FROM THE PAGE FINGERPRINT. `pageFingerprint` in
 * `NaviBrowserAgent` answers "did anything change?". This answers "did I just do
 * this?". They sound like the same question and are not, and the difference is
 * the whole mytek.tn failure:
 *
 *   The agent typed `pc gamer` into ref 7 fourteen times. Every call returned
 *   `ok:true`. The page-based streak was reset on every successful action, so it
 *   never counted past one, and the stall detector built to catch exactly this
 *   was disarmed by the thing it was supposed to catch.
 *
 * A no-op that succeeds is invisible to a page-change test and obvious to an
 * action-identity test. Hence this file.
 *
 * WHY IT IS PURE AND COMMONJS. `npm run check` runs under bare node with no
 * bundler — same reason as `agentGuards` and `conversationRouting`. A stall
 * detector that can only be exercised by driving a real WebView is a stall
 * detector nobody exercises.
 */

/**
 * How many identical actions in a row are tolerated, counted as OCCURRENCES.
 *
 * Two, not three: the second identical action has already told us everything the
 * third would, and each wasted step is a real second of the user's time.
 *
 * The unit matters and is easy to get wrong — `repeats` below counts
 * REPETITIONS, so it is one less than occurrences. Mixing the two is an
 * off-by-one that makes the detector fire a step late.
 */
const REPEAT_ACTION_LIMIT = 2;

/**
 * Host + path for navigate identity (no query/hash — those can carry secrets
 * and churn). Used so two navigates to the same Wikipedia article collide,
 * while home vs article do not.
 */
function navigateUrlKey(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  try {
    const withScheme = /^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`;
    const u = new URL(withScheme);
    const host = u.hostname.replace(/^www\./i, '').toLowerCase();
    let path = u.pathname || '/';
    if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
    return `${host}${path}`;
  } catch {
    return raw
      .toLowerCase()
      .replace(/^[a-z]+:\/\//, '')
      .replace(/^www\./, '')
      .split(/[?#]/)[0]
      .replace(/\/$/, '');
  }
}

/** True when both URLs point at the same host+path (ignoring www / trailing /). */
function urlsMatch(a, b) {
  const ka = navigateUrlKey(a);
  const kb = navigateUrlKey(b);
  return !!ka && !!kb && ka === kb;
}

/**
 * A stable identity for an action.
 *
 * THE TYPED LENGTH, NOT THE TYPED TEXT. Two different queries that happen to be
 * the same length are not literally the same action, and this will call them
 * equal — accepted deliberately, because the alternative is putting user input
 * into a value that is logged and compared. The false-positive costs one
 * clarifying question; the alternative leaks what someone typed.
 *
 * Navigate includes host+path so reloading the same page is a repeat, while
 * going from `/wiki/` to `/wiki/Rome` is a new action.
 *
 * `null` and `undefined` refs collapse to the same key, which is correct: a
 * page-level action like `scroll` has no target to distinguish.
 */
function actionKey(action) {
  if (!action || typeof action !== 'object' || !action.type) return '';
  if (action.type === 'navigate') {
    return `navigate|${navigateUrlKey(action.url)}|0`;
  }
  const value = action.type === 'type' ? action.text : action.value;
  const size = typeof value === 'string' ? value.length : 0;
  return `${action.type}|${action.ref ?? ''}|${size}`;
}

/**
 * The repeat streak after seeing `action`, given what came before.
 *
 * Returns `{ key, repeats, isStall }`. `repeats` counts REPETITIONS, not
 * occurrences: the first time an action is seen it is 0, the second time 1.
 */
function trackRepeat(action, { lastKey = '', repeats = 0, limit = REPEAT_ACTION_LIMIT } = {}) {
  const key = actionKey(action);

  // An unidentifiable action resets rather than accumulating: counting a stall
  // on actions we cannot tell apart would fire on anything.
  if (!key) return { key: '', repeats: 0, isStall: false };

  if (key !== lastKey) return { key, repeats: 0, isStall: false };

  const nextRepeats = repeats + 1;
  // Repetitions -> occurrences: the run of identical actions includes the first
  // one, which was not itself a repetition. `limit` is in occurrences.
  const occurrences = nextRepeats + 1;
  return { key, repeats: nextRepeats, isStall: occurrences >= limit };
}

/**
 * May a successful action reset the no-progress and asking budgets?
 *
 * THE LINE THAT CAUSED THE BUG was `if (result.ok) { resetEverything() }`.
 * Success is necessary and not sufficient: the action also has to have been new.
 *
 * Deliberately NOT conditioned on the page having changed. A successful `type`
 * into the second field of a form leaves URL and refs identical, and demanding a
 * page change here would call a working multi-field flow a stall — the opposite
 * error, and a more damaging one.
 */
function countsAsProgress(result, repeats) {
  return !!result?.ok && repeats === 0;
}

module.exports = {
  actionKey,
  navigateUrlKey,
  urlsMatch,
  trackRepeat,
  countsAsProgress,
  REPEAT_ACTION_LIMIT,
};
