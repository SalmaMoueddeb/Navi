/**
 * NAVI — telling the user what is happening, and offering a way out.
 *
 * TWO FAILURES FROM THE SCREENSHOTS, both fixed here:
 *
 *   « Problème 11/14 » — a step counter left on screen for a terminal state,
 *   which reads as eleven problems out of fourteen.
 *
 *   Two stacked error bubbles whose only control was « Fermer » — which closes
 *   the message and leaves the user exactly where they were.
 *
 * And the quieter one: for a whole run the only thing that moved was a number.
 * A counter cannot distinguish working from stuck, which is precisely what the
 * mytek run needed the user to be able to see.
 *
 * Run: node services/__manual__/actionNarration.check.js
 */

const assert = require('assert');
const {
  narrateAction,
  shouldShowSteps,
  terminalActions,
  MAX_LABEL,
} = require('../calculations/actionNarration');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const ELEMENTS = [
  { ref: '7', label: 'Rechercher' },
  { ref: '9', label: 'Où allez-vous ?' },
];

// --- narration -------------------------------------------------------------

check('an action names the thing the user can see on screen', () => {
  assert.strictEqual(
    narrateAction({ type: 'type', ref: '9' }, ELEMENTS),
    'Navi remplit « Où allez-vous ? »'
  );
  assert.strictEqual(
    narrateAction({ type: 'click', ref: '7' }, ELEMENTS),
    'Navi clique sur « Rechercher »'
  );
});

check('an action with no label still says something true', () => {
  assert.strictEqual(narrateAction({ type: 'scroll' }, ELEMENTS), 'Navi fait défiler la page');
  assert.strictEqual(
    narrateAction({ type: 'click', ref: '404' }, ELEMENTS),
    'Navi clique'
  );
});

check('every action type has French, none leaks the raw verb', () => {
  const types = [
    'click', 'type', 'select', 'openAndPick', 'submit',
    'scroll', 'scrollTo', 'navigate', 'wait', 'ask', 'done',
  ];
  for (const type of types) {
    const line = narrateAction({ type }, []);
    assert.ok(line.startsWith('Navi'), `${type}: ${line}`);
    assert.ok(!line.includes(type), `raw verb leaked for ${type}: ${line}`);
  }
});

check('an unknown action type degrades to a true sentence', () => {
  // Better vague and French than precise and untranslated: a user reading
  // "openAndPickV2" learns nothing.
  const line = narrateAction({ type: 'openAndPickV2', ref: '7' }, ELEMENTS);
  assert.ok(line.startsWith('Navi'));
  assert.ok(!line.includes('openAndPickV2'));
});

check('a long label is truncated so the header cannot wrap', () => {
  const long = [{ ref: '1', label: 'Acceptez-vous de recevoir nos offres commerciales par email' }];
  const line = narrateAction({ type: 'click', ref: '1' }, long);
  assert.ok(line.includes('…'), line);
  assert.ok(line.length < 60, `too long for one line: ${line}`);
});

check('a label of pure whitespace is treated as absent', () => {
  const line = narrateAction({ type: 'click', ref: '1' }, [{ ref: '1', label: '   ' }]);
  assert.strictEqual(line, 'Navi clique');
});

check('a missing action never produces an empty line', () => {
  for (const bad of [null, undefined, {}, { ref: '7' }]) {
    const line = narrateAction(bad, ELEMENTS);
    assert.ok(line && line.length > 3, JSON.stringify(bad));
  }
});

// --- the counter -----------------------------------------------------------

check('the step counter shows only while steps are being taken', () => {
  // « Problème 11/14 ». A count of steps means nothing once they have stopped.
  assert.strictEqual(shouldShowSteps('running'), true);
  assert.strictEqual(shouldShowSteps('paused'), true);

  for (const terminal of ['error', 'stuck', 'budget', 'done', 'blocked', 'refused']) {
    assert.strictEqual(shouldShowSteps(terminal), false, terminal);
  }
});

// --- a way out -------------------------------------------------------------

check('every failure state offers a retry and a way to carry on alone', () => {
  for (const status of ['error', 'stuck', 'budget', 'blocked']) {
    const actions = terminalActions(status);
    const ids = actions.map((a) => a.id);
    assert.ok(ids.includes('retry'), `${status} has no retry`);
    assert.ok(ids.includes('dismiss'), `${status} has no way out`);
    assert.ok(actions.some((a) => a.primary), `${status} has no primary action`);
  }
});

check('every terminal state offers at least one action', () => {
  // The whole point: no ending may leave the user with nothing to press.
  for (const status of ['done', 'awaiting_user', 'error', 'stuck', 'budget', 'blocked', 'refused']) {
    assert.ok(terminalActions(status).length > 0, status);
  }
});

check('the pre-payment stop does NOT offer a retry', () => {
  // `awaiting_user` here is success: the agent walked the flow to the pay button
  // and the remaining step is deliberately the user's. Offering "Réessayer"
  // would invite them to ask the agent to do the one thing it must not.
  const ids = terminalActions('awaiting_user').map((a) => a.id);
  assert.deepStrictEqual(ids, ['dismiss']);
});

check('a running state offers no terminal actions', () => {
  assert.deepStrictEqual(terminalActions('running'), []);
  assert.deepStrictEqual(terminalActions('paused'), []);
});

check('every label is French and readable', () => {
  for (const status of ['done', 'error', 'stuck', 'awaiting_user', 'refused']) {
    for (const action of terminalActions(status)) {
      assert.ok(action.label.length > 2 && action.label.length < 25, action.label);
      assert.ok(!/[a-z]+_[a-z]+/.test(action.label), `looks like an id: ${action.label}`);
    }
  }
});

check('the label cap is the documented one', () => {
  assert.strictEqual(MAX_LABEL, 28);
});

console.log(`\n${checks} checks passed`);
