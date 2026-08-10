/**
 * NAVI — what to try when an action achieved nothing.
 *
 * Four of these decisions already lived inside `_runLoop` and worked; they were
 * simply unreachable from a test. The fifth — `use_vision` on a click that
 * succeeded and moved nothing — is new, and it is the signature of the failure
 * that started this whole effort: a synthetic click absorbed by an overlay, or
 * by a widget that only listens for `pointerdown`.
 *
 * ORDER IS THE DESIGN. `wrong_field` is checked before everything because it is
 * the only case where we know exactly what to ask. `stale_ref` before the vision
 * check because a moved element is not a silent one. And the repeat question
 * last, because it is the one that costs the user a turn.
 *
 * Run: node services/__manual__/recoveryStrategies.check.js
 */

const assert = require('assert');
const { suggestRecovery, MAX_ATTEMPTS_BEFORE_ASKING } = require('../calculations/recoveryStrategies');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const CLICK = { type: 'click', ref: '8' };
const snap = () => ({ url: 'https://x.tn', elements: [] });

// --- the new one -----------------------------------------------------------

check('a click that succeeded and changed nothing asks for a screenshot', () => {
  // THE case. `ok` with no change is exactly what an overlay-absorbed click
  // looks like, and no length of element list can show it — a picture can.
  const recovery = suggestRecovery(CLICK, { ok: true, changed: false }, snap(), {});
  assert.strictEqual(recovery.strategy, 'use_vision');
  assert.strictEqual(recovery.reason, 'click_had_no_effect');
});

check('a click that DID change something needs no recovery', () => {
  assert.strictEqual(suggestRecovery(CLICK, { ok: true, changed: true }, snap(), {}), null);
});

check('vision is for clicks, not for typing', () => {
  // A `type` that did not stick is a framework reverting a value; a picture of
  // an empty field adds nothing the executor did not already report.
  const recovery = suggestRecovery(
    { type: 'type', ref: '7', text: 'pc gamer' },
    { ok: true, changed: false },
    snap(),
    {}
  );
  assert.notStrictEqual(recovery?.strategy, 'use_vision');
});

// --- the ones that were already in the loop --------------------------------

check('a timeout is retried once, after a wait', () => {
  const recovery = suggestRecovery(CLICK, { ok: false, error: 'timeout' }, snap(), {
    attemptCount: 1,
  });
  assert.strictEqual(recovery.strategy, 'retry_with_wait');
  assert.ok(recovery.waitMs >= 1000);
  assert.deepStrictEqual(recovery.thenRetry, CLICK);
});

check('a timeout is not retried forever', () => {
  const recovery = suggestRecovery(CLICK, { ok: false, error: 'timeout' }, snap(), {
    attemptCount: MAX_ATTEMPTS_BEFORE_ASKING,
  });
  assert.notStrictEqual(recovery?.strategy, 'retry_with_wait');
});

check('a stale ref does not ask for an explicit re-read', () => {
  // The loop re-snapshots at the top of every pass. Instructing it to do so
  // again would be a second answer to a question already settled.
  for (const error of ['stale_ref', 'ref_not_found']) {
    const recovery = suggestRecovery(CLICK, { ok: false, error }, snap(), {});
    assert.strictEqual(recovery.strategy, 'stale_ref');
    assert.ok(!('action' in recovery), 'it must suggest nothing to perform');
  }
});

check('a wrong-field block asks a question that names the problem', () => {
  const recovery = suggestRecovery(
    { type: 'type', ref: '4', text: 'Paris' },
    { ok: false },
    snap(),
    { guardReason: 'wrong_field' }
  );
  assert.strictEqual(recovery.strategy, 'ask_user_wrong_field');
  assert.ok(recovery.question.includes('?'));
});

check('the wrong-field question outranks everything else', () => {
  // Even on a timeout: we know precisely what went wrong, so guessing would be
  // a worse answer than the one we have.
  const recovery = suggestRecovery(CLICK, { ok: false, error: 'timeout' }, snap(), {
    guardReason: 'wrong_field',
    attemptCount: 1,
  });
  assert.strictEqual(recovery.strategy, 'ask_user_wrong_field');
});

check('two identical covered attempts ask about the overlay, not a form field', () => {
  const history = [CLICK, CLICK];
  const recovery = suggestRecovery(CLICK, { ok: false, error: 'covered' }, snap(), {
    history,
    attemptCount: MAX_ATTEMPTS_BEFORE_ASKING,
    coveredNavigateTried: true,
  });
  assert.strictEqual(recovery.strategy, 'ask_user_covered');
  assert.ok(/bandeau|cache/i.test(recovery.question));
  assert.ok(!/Remplissez/i.test(recovery.question));
});

check('a repeat count without matching history does not ask', () => {
  // Attempts at DIFFERENT actions are progress, not a loop.
  // (covered has its own path — use an unknown error here.)
  const recovery = suggestRecovery(
    CLICK,
    { ok: false, error: 'element_disabled' },
    snap(),
    {
      history: [{ type: 'type', ref: '7', text: 'a' }, { type: 'scroll' }],
      attemptCount: 3,
    }
  );
  assert.strictEqual(recovery, null);
});

// --- nothing invented ------------------------------------------------------

check('an ordinary failure with no known remedy returns null', () => {
  // Returning a strategy for everything would mean the loop never gives up, and
  // "keeps trying forever" is a worse failure than "stopped and said so".
  assert.strictEqual(
    suggestRecovery(CLICK, { ok: false, error: 'element_disabled' }, snap(), {}),
    null
  );
});

check('garbage input never throws and never invents a strategy', () => {
  for (const [action, result] of [
    [null, null],
    [undefined, {}],
    [CLICK, undefined],
    [{}, { ok: true }],
  ]) {
    const recovery = suggestRecovery(action, result, snap(), {});
    assert.ok(recovery === null || typeof recovery.strategy === 'string');
  }
});

// --- the cpxwwp run: two failures that had no strategy at all ---------------

check('a covered element asks for a picture, not another blind retry', () => {
  // boulanger.com, three times against the sort control:
  //   act      {"type":"click","ref":"33","ok":false,"error":"covered"}
  //   recovery {"reason":"covered","strategy":null}
  // null means 'go round again', so the planner re-proposed the same covered
  // element and got the same refusal. Whatever is on top of it is visible and
  // is not in the element list.
  const out = suggestRecovery(
    { type: 'click', ref: '33' },
    { ok: false, error: 'covered' },
    { elements: [{ ref: '33' }] },
    { history: [], attemptCount: 1 }
  );
  assert.strictEqual(out && out.strategy, 'use_vision');
});

check('second covered on CMP overlay dismisses, does not invent a search field', () => {
  const out = suggestRecovery(
    { type: 'click', ref: '41' },
    {
      ok: false,
      error: 'covered',
      coveredBy: 'div',
      coveredBySelector: 'div#onetrust-banner-sdk',
      coveredByText: 'Accepter les cookies',
    },
    { url: 'https://www.mytek.tn/catalog', elements: [{ ref: '41', href: '/p/1' }] },
    { history: [], attemptCount: 2, pageUrl: 'https://www.mytek.tn/catalog' }
  );
  assert.strictEqual(out && out.strategy, 'dismiss_overlay');
});

check('second covered with product href navigates same-site once', () => {
  const out = suggestRecovery(
    { type: 'click', ref: '52' },
    { ok: false, error: 'covered', coveredBy: 'div', coveredBySelector: 'div.sticky' },
    {
      url: 'https://www.mytek.tn/catalogsearch',
      elements: [{ ref: '52', href: '/pc-gamer-xyz.html' }],
    },
    {
      history: [],
      attemptCount: 2,
      targetHref: '/pc-gamer-xyz.html',
      pageUrl: 'https://www.mytek.tn/catalogsearch',
      coveredNavigateTried: false,
    }
  );
  assert.strictEqual(out && out.strategy, 'navigate_href');
  assert.ok(String(out.url).includes('mytek.tn'));
  assert.ok(String(out.url).includes('pc-gamer'));
});

check('second covered without CMP/href asks clearly about the overlay', () => {
  const out = suggestRecovery(
    { type: 'click', ref: '41' },
    { ok: false, error: 'covered', coveredBy: 'div' },
    { url: 'https://www.mytek.tn/x', elements: [{ ref: '41' }] },
    {
      history: [],
      attemptCount: 2,
      pageUrl: 'https://www.mytek.tn/x',
      coveredNavigateTried: true,
    }
  );
  assert.strictEqual(out && out.strategy, 'ask_user_covered');
  assert.ok(/bandeau|cache/i.test(out.question));
  assert.ok(!/Remplissez/i.test(out.question));
});

check('typing into something that is not a field re-plans, never asks', () => {
  // The planner aimed 'type' at a product link. The user already said what to
  // search for; this is the planner's mistake to correct, not a question.
  const out = suggestRecovery(
    { type: 'type', ref: '15', text: 'aspirateur' },
    { ok: false, error: 'not_editable' },
    { elements: [{ ref: '15' }] },
    { history: [], attemptCount: 1 }
  );
  assert.strictEqual(out && out.strategy, 'stale_ref');
});

check('covered by details accordion clears the coverer first', () => {
  // Boulanger: Trier par sits under open "Famille de produits" <details>.
  const out = suggestRecovery(
    { type: 'click', ref: '13' },
    {
      ok: false,
      error: 'covered',
      coveredBy: 'details',
      coveredBySelector: 'details#facets-items-0.facets-items__lvl1',
      coveredByText: 'Famille de produit',
      coveredByRef: '40',
    },
    {
      url: 'https://www.boulanger.com/resultats?tr=aspirateur',
      elements: [
        { ref: '13', tag: 'button', label: 'Trier par' },
        { ref: '40', tag: 'details', label: 'Famille de produits' },
      ],
    },
    { history: [], attemptCount: 1 }
  );
  assert.strictEqual(out && out.strategy, 'clear_coverer');
  assert.strictEqual(String(out.ref), '40');
});

check('covered by accordion without ref scrolls the target into view', () => {
  const out = suggestRecovery(
    { type: 'click', ref: '13' },
    {
      ok: false,
      error: 'covered',
      coveredBy: 'details',
      coveredBySelector: 'details#facets-items-0',
      coveredByText: 'Famille de produit',
    },
    { elements: [{ ref: '13', tag: 'button', label: 'Trier par' }] },
    { history: [], attemptCount: 1 }
  );
  assert.strictEqual(out && out.strategy, 'scroll_to_target');
  assert.strictEqual(String(out.ref), '13');
});

check('covered by sticky Boulanger header scrolls Filtrer into view (sid et9dl5)', () => {
  const { looksLikeStickyChromeCover } = require('../calculations/recoveryStrategies');
  const result = {
    ok: false,
    error: 'covered',
    coveredBy: 'div',
    coveredBySelector: 'div.header__content-navigation',
    coveredByText: "Besoin d'aide ? Me connecter Bonjour Mon compte",
  };
  assert.strictEqual(looksLikeStickyChromeCover(result), true);
  const out = suggestRecovery(
    { type: 'click', ref: '13' },
    result,
    { elements: [{ ref: '13', tag: 'button', label: 'Filtrer', id: 'filterBtn' }] },
    { history: [], attemptCount: 1 }
  );
  assert.strictEqual(out && out.strategy, 'scroll_to_target');
  assert.strictEqual(String(out.ref), '13');
  assert.strictEqual(out.reason, 'covered_by_sticky_header');
});

console.log(`\n${checks} checks passed`);
