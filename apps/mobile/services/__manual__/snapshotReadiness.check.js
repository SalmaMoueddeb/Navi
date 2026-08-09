/**
 * NAVI — the agent must not give up on a page that is merely slow.
 *
 * WHAT THIS PREVENTS, CONCRETELY. The browser agent navigated to decathlon.com,
 * waited a flat 1400ms, asked the page for a snapshot once, got silence, and
 * ended the session at step 0/12 with "Navi n'a pas pu lire la page" — while
 * the page was sitting there, fully loaded, in front of the user.
 *
 * The silence was not a broken page. `requestSnapshotJs` is guarded by
 * `window.__navi && ...`, and before the WebView runs `injectedJavaScript` that
 * expression posts nothing at all. So a slow page and a dead page are the same
 * observation, and the agent picked the wrong one every time.
 *
 * Time is injected, so these run in milliseconds rather than the ~16s of real
 * waiting they describe.
 *
 * Run: node services/__manual__/snapshotReadiness.check.js
 */

const assert = require('assert');
const {
  waitForSnapshot,
  READY_ATTEMPT_TIMEOUT_MS,
  READY_RETRY_MS,
  READY_BUDGET_MS,
} = require('../calculations/snapshotReadiness');

let checks = 0;
function check(label, fn) {
  return fn().then(() => {
    checks += 1;
    console.log(`  ok  ${label}`);
  });
}

/**
 * A fake clock and a fake page.
 *
 * `becomesReadyAtMs` is when `injectedJavaScript` has run. Before that the page
 * is silent and the attempt burns its whole timeout; after it, the answer is
 * immediate — which is what a synchronous DOM walk really does.
 */
function fakePage({ becomesReadyAtMs, alwaysErrors = false }) {
  let clock = 0;
  const state = { attempts: 0, waitingAnnounced: 0 };

  return {
    state,
    now: () => clock,
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    attempt: (timeoutMs) => {
      state.attempts += 1;
      if (clock >= becomesReadyAtMs) {
        if (alwaysErrors) return Promise.resolve({ error: 'boom' });
        return Promise.resolve({ url: 'https://decathlon.com', elements: [{ ref: '1' }] });
      }
      clock += timeoutMs; // silence costs the full attempt timeout
      return Promise.resolve(null);
    },
    onWaiting: () => {
      state.waitingAnnounced += 1;
    },
  };
}

async function main() {
  await check('a page that is ready immediately costs no extra wait', async () => {
    const page = fakePage({ becomesReadyAtMs: 0 });
    const snapshot = await waitForSnapshot(page);
    assert.ok(snapshot, 'should return a snapshot');
    assert.strictEqual(page.state.attempts, 1, 'should not retry a page that answered');
    assert.strictEqual(page.now(), 0, 'a fast page must not be slowed down by the retry policy');
    assert.strictEqual(page.state.waitingAnnounced, 0, 'nothing to announce');
  });

  await check('a decathlon-speed page (3s) succeeds instead of failing at 0/12', async () => {
    // THE REGRESSION THIS FILE EXISTS FOR.
    const page = fakePage({ becomesReadyAtMs: 3000 });
    const snapshot = await waitForSnapshot(page);
    assert.ok(snapshot, 'a page that loads in 3s must be read, not abandoned');
    assert.ok(page.state.attempts > 1, 'should have retried');
    assert.ok(page.now() < READY_BUDGET_MS, 'should succeed well inside the budget');
  });

  await check('a very slow page (8s) is still waited for', async () => {
    const page = fakePage({ becomesReadyAtMs: 8000 });
    assert.ok(await waitForSnapshot(page), 'should still get there');
  });

  await check('a page that never becomes scriptable gives up, and does so bounded', async () => {
    const page = fakePage({ becomesReadyAtMs: Infinity });
    const snapshot = await waitForSnapshot(page);
    assert.strictEqual(snapshot, null, 'must eventually return null, not hang');
    // Bounded: the loop stops once the budget is spent, and cannot exceed it by
    // more than one attempt plus one retry pause.
    assert.ok(
      page.now() <= READY_BUDGET_MS + READY_ATTEMPT_TIMEOUT_MS + READY_RETRY_MS,
      `gave up at ${page.now()}ms, expected within budget + one attempt`
    );
  });

  await check('the user is told once that the page is still loading', async () => {
    const page = fakePage({ becomesReadyAtMs: 5000 });
    await waitForSnapshot(page);
    // Once, not per attempt: a status line that rewrites itself every 1.6s reads
    // as thrashing rather than as waiting.
    assert.strictEqual(page.state.waitingAnnounced, 1);
  });

  await check('quiet mode says nothing (the Agent 6 fetch must not narrate)', async () => {
    const page = fakePage({ becomesReadyAtMs: 5000 });
    await waitForSnapshot({ ...page, onWaiting: null });
    assert.strictEqual(page.state.waitingAnnounced, 0);
  });

  await check('stopping is obeyed during the wait, not after it', async () => {
    // "Reprendre la main" must take effect while a slow page is being waited
    // for — otherwise the user presses stop and watches it keep going.
    //
    // The stop is driven off the fake clock rather than a real timer: `sleep`
    // here resolves synchronously, so a setTimeout would never get a turn and
    // the test would be asserting nothing.
    const page = fakePage({ becomesReadyAtMs: Infinity });
    const snapshot = await waitForSnapshot({
      ...page,
      isStopped: () => page.state.attempts >= 2,
    });
    assert.strictEqual(snapshot, null);
    assert.strictEqual(page.state.attempts, 2, 'must stop at the signal, not run the budget out');
    assert.ok(page.now() < READY_BUDGET_MS, 'should not have spent the full budget');
  });

  await check('a page that answers with its own error is retried, then given up on', async () => {
    // Distinct from silence: the page DID reply and said it could not read
    // itself. Worth retrying (it can be a transient mid-navigation DOM), but
    // not worth pretending it succeeded.
    const page = fakePage({ becomesReadyAtMs: 0, alwaysErrors: true });
    const snapshot = await waitForSnapshot(page);
    assert.strictEqual(snapshot, null, 'an errored snapshot is not a usable one');
    assert.ok(page.state.attempts > 1, 'should have retried before giving up');
  });

  await check('a page that already returned 503 is not waited out', async () => {
    // THE 16 WASTED SECONDS. In the run that prompted this, a product page came
    // back HTTP 503, the script never loaded, and the agent made ten identical
    // silent attempts before giving up and blaming its own script. The host knew
    // the status the whole time; the agent had no way to hear about it.
    //
    // Silence is only ambiguous while the page might still be loading. Once the
    // load has FAILED, the retry policy is buying nothing.
    const page = fakePage({ becomesReadyAtMs: Infinity });
    const snapshot = await waitForSnapshot({
      ...page,
      isPageDead: () => 'http_503',
    });

    assert.strictEqual(snapshot, null);
    assert.strictEqual(page.state.attempts, 0, 'must not ask a page that already failed');
    assert.strictEqual(page.now(), 0, 'must not spend any of the budget');
  });

  await check('a load that fails mid-wait stops the retries there', async () => {
    // The navigation is still in flight when the first attempt goes out, so the
    // failure can land after the loop has started. Checked at the top of every
    // pass rather than once, for exactly this.
    const page = fakePage({ becomesReadyAtMs: Infinity });
    let failed = false;
    const snapshot = await waitForSnapshot({
      ...page,
      isPageDead: () => failed,
      attempt: async (timeoutMs) => {
        const result = await page.attempt(timeoutMs);
        if (page.state.attempts >= 2) failed = true;
        return result;
      },
    });

    assert.strictEqual(snapshot, null);
    assert.strictEqual(page.state.attempts, 2, 'should stop as soon as the load fails');
    assert.ok(page.now() < READY_BUDGET_MS, 'must not run the budget out');
  });

  await check('a healthy page is unaffected by the dead-page check', async () => {
    // The regression that matters in the other direction: a working page must
    // not be abandoned because the predicate is present.
    const page = fakePage({ becomesReadyAtMs: 2000 });
    const snapshot = await waitForSnapshot({ ...page, isPageDead: () => false });
    assert.ok(snapshot, 'a page that comes up must still be read');
  });

  await check('the dead-page outcome is reported for the log', async () => {
    // `snapshot_wait{outcome:"page_unavailable"}` is what replaces ten lines of
    // `outcome:"silence"` in the trace.
    const page = fakePage({ becomesReadyAtMs: Infinity });
    const outcomes = [];
    await waitForSnapshot({
      ...page,
      isPageDead: () => 'http_503',
      onAttempt: ({ outcome, error }) => outcomes.push([outcome, error]),
    });

    assert.deepStrictEqual(outcomes, [['page_unavailable', 'http_503']]);
  });

  // --- waiting for CONTENT, not merely for an answer -----------------------
  //
  // A single-page app answers a snapshot the moment `injectedJavaScript` has
  // run, which is before its DOM has anything in it. For the element loop that
  // is fine — an empty element list is a real observation the planner acts on.
  // For Agent 6 it is not: an empty page is refused server-side, and on the
  // fnac.com run that refusal cost one of the four analyses the session is
  // allowed — and was retried twice, because it arrived as a 502.
  //
  // So the analysis path passes `isUsable` and keeps waiting, inside the SAME
  // budget, until the page has something in it.

  /** A page whose script answers at 0ms but whose DOM fills in later. */
  function hydratingPage({ hasContentAtMs }) {
    let clock = 0;
    return {
      state: { attempts: 0 },
      now: () => clock,
      sleep: (ms) => {
        clock += ms;
        return Promise.resolve();
      },
      attempt: function attemptFn(timeoutMs) {
        this.state.attempts += 1;
        // The script is up from the start: it always answers, immediately.
        return Promise.resolve(
          clock >= hasContentAtMs
            ? { url: 'https://www.fnac.com/', html: '<h1>PC gamer</h1>', elements: [{ ref: '7' }] }
            : { url: 'https://www.fnac.com/', html: '<div id="root"></div>', elements: [] }
        );
      },
    };
  }

  await check('the analysis path waits for a hydrating page to have content', async () => {
    const page = hydratingPage({ hasContentAtMs: 1200 });
    const snapshot = await waitForSnapshot({
      attempt: page.attempt.bind(page),
      now: page.now,
      sleep: page.sleep,
      isUsable: (snap) => /<h1|<p\b|<title/i.test(String(snap && snap.html)),
    });

    assert.ok(snapshot, 'must eventually get the hydrated page');
    assert.ok(/PC gamer/.test(snapshot.html), 'must be the page WITH content');
    assert.ok(page.state.attempts > 1, 'must have waited rather than taken the shell');
  });

  await check('a page that never fills in gives up bounded, not forever', async () => {
    const page = hydratingPage({ hasContentAtMs: Infinity });
    const snapshot = await waitForSnapshot({
      attempt: page.attempt.bind(page),
      now: page.now,
      sleep: page.sleep,
      isUsable: (snap) => /<h1|<p\b|<title/i.test(String(snap && snap.html)),
    });

    assert.strictEqual(snapshot, null, 'must not hang on a page that stays empty');
    assert.ok(page.now() <= READY_BUDGET_MS + READY_RETRY_MS, 'must respect the budget');
  });

  await check('without isUsable, an empty answer is still accepted', async () => {
    // The element loop must keep its existing behaviour exactly: an empty
    // element list is a real observation, not a reason to wait 15 seconds.
    const page = hydratingPage({ hasContentAtMs: Infinity });
    const snapshot = await waitForSnapshot({
      attempt: page.attempt.bind(page),
      now: page.now,
      sleep: page.sleep,
    });

    assert.ok(snapshot, 'the default path must not have become stricter');
    assert.strictEqual(page.state.attempts, 1);
  });

  console.log(`\n${checks} checks passed.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
