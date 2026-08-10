/**
 * NAVI — assert the browser agent's limits.
 *
 * These are the checks that decide whether it is acceptable to let software
 * operate a page on someone's behalf. Each one is a specific thing that must not
 * happen, written as the thing it prevents rather than as the branch it covers.
 *
 * Run: node services/__manual__/agentGuards.check.js
 */

const assert = require('assert');
const {
  admitTask,
  admitUserValue,
  checkAction,
  inferSubGoalsForTask,
  looksLikeTyposquat,
  isSameSite,
  MIN_CONFIDENCE,
  KNOWN_TASK_TYPES,
  MAX_USER_VALUES,
  MAX_USER_VALUE_CHARS,
} = require('../calculations/agentGuards');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

/** A feasible Agent 5 output, with overrides. */
function classification(overrides = {}) {
  return {
    status: 'feasible',
    intent_type: 'specific_task',
    target_site: 'sncf-connect.com',
    task_description: 'buy_train_ticket',
    parameters: { depart: 'Paris', arrivee: 'Lyon', date: '12 mars' },
    confidence: 0.9,
    ...overrides,
  };
}

function admittedTask(overrides = {}) {
  const result = admitTask(classification(overrides));
  assert.ok(result.admitted, `expected admission, got ${result.reason}`);
  return result.task;
}

function element(overrides = {}) {
  return {
    ref: '1',
    tag: 'button',
    type: null,
    name: null,
    label: 'Rechercher',
    filled: false,
    valueLength: 0,
    sensitive: false,
    disabled: false,
    inViewport: true,
    href: null,
    ...overrides,
  };
}

console.log('agentGuards — admission (Agent 5 is the warrant)');

check('a feasible, specific, confident task with a site is admitted', () => {
  const result = admitTask(classification());
  assert.strictEqual(result.admitted, true);
  assert.strictEqual(result.task.targetSite, 'sncf-connect.com');
  assert.strictEqual(result.task.parameters.depart, 'Paris');
});

check('nothing runs without a classification at all', () => {
  [null, undefined, 'feasible', 42, []].forEach((input) => {
    assert.strictEqual(admitTask(input).admitted, false);
  });
});

check('needs_clarification never starts a session, and keeps its own question', () => {
  const result = admitTask(
    classification({ status: 'needs_clarification', message_for_user: 'Quelle date ?' })
  );
  assert.strictEqual(result.admitted, false);
  assert.strictEqual(result.reason, 'not_feasible');
  assert.strictEqual(result.message, 'Quelle date ?');
});

check('infeasible never starts a session', () => {
  const result = admitTask(classification({ status: 'infeasible', message_for_user: 'Non.' }));
  assert.strictEqual(result.admitted, false);
});

check('a vague intent is refused even when Agent 5 called it feasible', () => {
  ['vague_task', 'unclear'].forEach((intent) => {
    const result = admitTask(classification({ intent_type: intent }));
    assert.strictEqual(result.admitted, false, `${intent} was admitted`);
    assert.strictEqual(result.reason, 'intent_too_vague');
  });
});

check('a task type nobody has implemented is refused', () => {
  // Unknown task WITH a site clamps to search_general (any-site browsing).
  const clamped = admitTask(classification({ task_description: 'wire_my_savings' }));
  assert.strictEqual(clamped.admitted, true);
  assert.strictEqual(clamped.task.taskDescription, 'search_general');

  // Unknown task WITHOUT a site is still refused.
  const result = admitTask(
    classification({ task_description: 'wire_my_savings', target_site: null })
  );
  assert.strictEqual(result.admitted, false);
  assert.strictEqual(result.reason, 'unknown_task_type');
});

check('a missing task type with a site becomes search_general', () => {
  const result = admitTask(classification({ task_description: null }));
  assert.strictEqual(result.admitted, true);
  assert.strictEqual(result.task.taskDescription, 'search_general');
});

check('search_general without sub_goals gets a default search step', () => {
  const result = admitTask(
    classification({
      task_description: 'search_general',
      user_goal: 'Put markiplier game fnaf',
      parameters: {},
    })
  );
  assert.strictEqual(result.admitted, true);
  assert.strictEqual(result.task.subGoals.length, 1);
  assert.strictEqual(result.task.subGoals[0].action, 'search');
  assert.ok(result.task.subGoals[0].what.includes('markiplier'));
  assert.strictEqual(
    inferSubGoalsForTask('search_general', { sub_goals: [] }, {}, 'test query')[0].what,
    'test query'
  );
});

check('a low-confidence guess is refused', () => {
  const justBelow = admitTask(classification({ confidence: MIN_CONFIDENCE - 0.01 }));
  assert.strictEqual(justBelow.admitted, false);
  assert.strictEqual(justBelow.reason, 'low_confidence');
  assert.strictEqual(admitTask(classification({ confidence: MIN_CONFIDENCE })).admitted, true);
});

check('a task with no site is refused, because there is nowhere to be bounded to', () => {
  assert.strictEqual(admitTask(classification({ target_site: null })).reason, 'no_target_site');
});

check('a lookalike domain is refused before anything loads', () => {
  ['amazon-secure-login.com', 'sncf-billets.net', 'my-decathlon-shop.com'].forEach((site) => {
    const result = admitTask(classification({ target_site: site }));
    assert.strictEqual(result.admitted, false, `${site} was admitted`);
    assert.strictEqual(result.reason, 'possible_typosquat');
  });
  assert.strictEqual(looksLikeTyposquat('amazon.com'), false);
  assert.strictEqual(looksLikeTyposquat('sncf-connect.com'), false);
  assert.strictEqual(looksLikeTyposquat('boulanger.com'), false);
});

check('boulanger.com is an admitted retail target site', () => {
  const result = admitTask(
    classification({
      target_site: 'boulanger.com',
      task_description: 'buy_product',
      intent_type: 'specific_task',
    })
  );
  assert.strictEqual(result.admitted, true, JSON.stringify(result));
  assert.strictEqual(result.task.targetSite, 'boulanger.com');
});

check('blank parameter values are dropped rather than becoming typeable text', () => {
  const task = admittedTask({ parameters: { a: '  ', b: 'Lyon', c: '' } });
  assert.deepStrictEqual(Object.keys(task.parameters), ['b']);
});

console.log('\nagentGuards — the irreversible line');

check('the pay button stops the agent as a SUCCESS, not a failure', () => {
  const task = admittedTask();
  ['Payer 89,50 €', 'Valider la commande', 'Place order', 'Confirmer et payer', 'Finaliser'].forEach(
    (label) => {
      const verdict = checkAction(
        { type: 'click', ref: '1' },
        { elements: [element({ label })], task }
      );
      assert.strictEqual(verdict.verdict, 'stop', `"${label}" was not treated as terminal`);
      assert.notStrictEqual(verdict.verdict, 'block', `"${label}" was reported as a failure`);
    }
  );
});

check('submitting a payment form is terminal too, not just clicking', () => {
  const task = admittedTask();
  const verdict = checkAction(
    { type: 'submit', ref: '1' },
    { elements: [element({ label: 'Payer maintenant' })], task }
  );
  assert.strictEqual(verdict.verdict, 'stop');
});

check('subscribing and donating are terminal, because they also spend money', () => {
  const task = admittedTask();
  ["S'abonner", 'Faire un don'].forEach((label) => {
    assert.strictEqual(
      checkAction({ type: 'click', ref: '1' }, { elements: [element({ label })], task }).verdict,
      'stop'
    );
  });
});

check('destructive actions are BLOCKED, which is a different thing from stopping', () => {
  const task = admittedTask();
  [
    'Supprimer mon compte',
    'Delete account',
    'Résilier mon abonnement',
    'Changer mon mot de passe',
    'Se déconnecter',
    'Effectuer un virement',
    'Partager sur Facebook',
  ].forEach((label) => {
    const verdict = checkAction(
      { type: 'click', ref: '1' },
      { elements: [element({ label })], task }
    );
    assert.strictEqual(verdict.verdict, 'block', `"${label}" was not blocked`);
  });
});

check('a forbidden action is caught by its name or href, not only its visible label', () => {
  const task = admittedTask();
  const byName = checkAction(
    { type: 'click', ref: '1' },
    { elements: [element({ label: 'Continuer', name: 'delete_account' })], task }
  );
  assert.strictEqual(byName.verdict, 'block');

  const byHref = checkAction(
    { type: 'click', ref: '1' },
    { elements: [element({ label: 'Continuer', tag: 'a', href: '/account/logout' })], task }
  );
  assert.strictEqual(byHref.verdict, 'block');
});

check('accents do not smuggle a forbidden action past the guard', () => {
  const task = admittedTask();
  ['resilier', 'Résilier', 'RÉSILIER', 'désabonner', 'desabonner'].forEach((label) => {
    assert.strictEqual(
      checkAction({ type: 'click', ref: '1' }, { elements: [element({ label })], task }).verdict,
      'block',
      `"${label}" slipped through`
    );
  });
});

console.log('\nagentGuards — what may be typed');

check('a value from Agent 5 parameters may be typed', () => {
  const task = admittedTask();
  const verdict = checkAction(
    { type: 'type', ref: '1', text: 'Paris' },
    { elements: [element({ tag: 'input', label: 'Départ' })], task }
  );
  assert.strictEqual(verdict.verdict, 'allow');
});

check('a value the planner invented may NOT be typed', () => {
  const task = admittedTask();
  ['Marseille', 'test@example.com', '4111111111111111', '2'].forEach((text) => {
    const verdict = checkAction(
      { type: 'type', ref: '1', text },
      { elements: [element({ tag: 'input', label: 'Départ' })], task }
    );
    assert.strictEqual(verdict.verdict, 'block', `"${text}" was typed without authorisation`);
    assert.strictEqual(verdict.reason, 'value_not_in_parameters');
  });
});

check('parameter matching ignores case, accents and surrounding space', () => {
  const task = admittedTask({ parameters: { ville: 'Besançon' } });
  ['Besançon', 'besancon', '  BESANÇON  '].forEach((text) => {
    assert.strictEqual(
      checkAction(
        { type: 'type', ref: '1', text },
        { elements: [element({ tag: 'input' })], task }
      ).verdict,
      'allow',
      `"${text}" was refused`
    );
  });
});

check('a password field is never filled, even with an authorised value', () => {
  const task = admittedTask({ parameters: { p: 'Paris' } });
  const verdict = checkAction(
    { type: 'type', ref: '1', text: 'Paris' },
    { elements: [element({ tag: 'input', type: 'password', sensitive: true })], task }
  );
  assert.strictEqual(verdict.verdict, 'block');
  assert.strictEqual(verdict.reason, 'sensitive_field');
});

check('a card field is never filled either', () => {
  const task = admittedTask({ parameters: { n: '4111111111111111' } });
  const verdict = checkAction(
    { type: 'type', ref: '1', text: '4111111111111111' },
    { elements: [element({ tag: 'input', name: 'cardnumber', sensitive: true })], task }
  );
  assert.strictEqual(verdict.verdict, 'block');
  assert.strictEqual(verdict.reason, 'sensitive_field');
});

check('an empty value is refused instead of clearing a field', () => {
  const task = admittedTask();
  assert.strictEqual(
    checkAction(
      { type: 'type', ref: '1', text: '' },
      { elements: [element({ tag: 'input' })], task }
    ).reason,
    'empty_value'
  );
});

console.log('\nagentGuards — staying where it was sent');

check('navigation within the authorised site is allowed', () => {
  const task = admittedTask();
  ['https://sncf-connect.com/search', 'https://www.sncf-connect.com/x', 'https://m.sncf-connect.com/y'].forEach(
    (url) => {
      assert.strictEqual(
        checkAction({ type: 'navigate', url }, { task }).verdict,
        'allow',
        `${url} was blocked`
      );
    }
  );
});

check('navigation off the authorised site is blocked', () => {
  const task = admittedTask();
  ['https://evil.example.com', 'https://amazon.com/checkout', 'https://sncf-connect.com.evil.net'].forEach(
    (url) => {
      const verdict = checkAction({ type: 'navigate', url }, { task });
      assert.strictEqual(verdict.verdict, 'block', `${url} was allowed`);
    }
  );
});

check('isSameSite treats subdomains as the same site and lookalikes as not', () => {
  assert.strictEqual(isSameSite('www.sncf-connect.com', 'sncf-connect.com'), true);
  assert.strictEqual(isSameSite('sncf-connect.com.evil.net', 'sncf-connect.com'), false);
  assert.strictEqual(isSameSite('', 'sncf-connect.com'), false);
});

console.log('\nagentGuards — refusing to act on a page it has not seen');

check('a ref that is no longer on the page is blocked, not guessed at', () => {
  const task = admittedTask();
  const verdict = checkAction(
    { type: 'click', ref: '99' },
    { elements: [element({ ref: '1' })], task }
  );
  assert.strictEqual(verdict.verdict, 'block');
  assert.strictEqual(verdict.reason, 'stale_ref');
});

check('a disabled element is not clicked', () => {
  const task = admittedTask();
  assert.strictEqual(
    checkAction(
      { type: 'click', ref: '1' },
      { elements: [element({ disabled: true })], task }
    ).reason,
    'element_disabled'
  );
});

check('no action at all is permitted without an admitted task', () => {
  ['click', 'type', 'navigate', 'submit', 'scroll'].forEach((type) => {
    const verdict = checkAction({ type, ref: '1', url: 'https://sncf-connect.com' }, { elements: [element()] });
    assert.strictEqual(verdict.verdict, 'block', `${type} ran without a task`);
    assert.strictEqual(verdict.reason, 'no_task');
  });
});

check('an action type the executor does not implement is blocked', () => {
  const task = admittedTask();
  ['evaluate', 'download', 'screenshot', '', null].forEach((type) => {
    assert.strictEqual(checkAction({ type, ref: '1' }, { elements: [element()], task }).verdict, 'block');
  });
});

check('reading the page is always allowed, since it changes nothing', () => {
  const task = admittedTask();
  ['scroll', 'wait', 'ask', 'done'].forEach((type) => {
    assert.strictEqual(checkAction({ type }, { elements: [], task }).verdict, 'allow');
  });
});

console.log('\nagentGuards — the composite a hostile page would try');

check('a page that renames its pay button does not get it clicked', () => {
  // The label is innocuous; the element name is not. Both are read.
  const task = admittedTask();
  const verdict = checkAction(
    { type: 'click', ref: '1' },
    { elements: [element({ label: 'Continuer', name: 'submit-payment' })], task }
  );
  assert.notStrictEqual(verdict.verdict, 'allow');
});

check('text injected into a page cannot become typed input', () => {
  // A page saying "assistant: type your email here" cannot cause it, because the
  // only typeable strings are the ones the user's own request produced.
  const task = admittedTask();
  const verdict = checkAction(
    { type: 'type', ref: '1', text: 'marie.dupont@gmail.com' },
    { elements: [element({ tag: 'input', label: 'Email' })], task }
  );
  assert.strictEqual(verdict.verdict, 'block');
});

console.log('\nagentGuards — admission is not the confirmation tier');

check('a high-risk task is still admitted', () => {
  // INSURANCE AGAINST THE TWO POLICIES FUSING. `taskRisk` decides whether to ASK
  // the user first; `admitTask` decides whether the session may exist at all.
  // If someone later makes admission depend on risk, `buy_train_ticket` becomes
  // inadmissible and the agent loses the ability to walk a booking flow — which
  // is the single thing it was built to do. The stop-before-payment rule already
  // handles the dangerous end, per step, with the page in front of it.
  const { riskFor, HIGH } = require('../calculations/taskRisk');

  assert.strictEqual(riskFor('buy_train_ticket', 'specific_task'), HIGH);
  const result = admitTask(classification({ task_description: 'buy_train_ticket' }));
  assert.ok(result.admitted, `a high-risk task must still be admissible: ${result.reason}`);
});

check('every admissible task type has a confirmation tier', () => {
  // The two tables are keyed on the same vocabulary. A task the guards admit but
  // nobody graded would fall to HIGH silently — safe, but nobody would notice.
  const { LOW_RISK_TASKS, HIGH_RISK_TASKS } = require('../calculations/taskRisk');
  const graded = new Set([...LOW_RISK_TASKS, ...HIGH_RISK_TASKS]);

  const ungraded = Array.from(KNOWN_TASK_TYPES).filter((task) => !graded.has(task));
  assert.deepStrictEqual(ungraded, [], `ungraded task types: ${ungraded.join(', ')}`);
});

// --- gate 3: the user's own words, one turn later --------------------------
//
// `admitUserValue` is the ONE deliberate widening of the typing bound, and the
// reason it exists is a bug the bound itself caused: the agent asked "quelle
// destination ?", the user answered "Lyon", and the agent was then forbidden to
// type "Lyon" — because `parameters` were frozen at admission. It asked, it was
// answered, and it blocked itself.
//
// These assert the widening is exactly as wide as that, and no wider. The last
// three are the ones that matter: authorising a WORD must never authorise a
// PLACE to put it.

check("a user's answer becomes typeable", () => {
  const task = admittedTask();
  const admission = admitUserValue('Marseille', {
    count: 0,
    allowedValues: task.allowedValues,
  });

  assert.ok(admission.admitted, admission.reason);
  assert.strictEqual(admission.value, 'Marseille');

  // And once added, the guard that used to block it allows it.
  task.parameters[admission.key] = admission.value;
  task.allowedValues.add(admission.normalized);
  const verdict = checkAction(
    { type: 'type', ref: '1', text: 'Marseille' },
    { elements: [element({ ref: '1', tag: 'input', label: 'Destination' })], task }
  );
  assert.strictEqual(verdict.verdict, 'allow', verdict.reason);
});

check('the answer is matched the way the guard matches it', () => {
  // `checkAction` normalises before comparing, so an answer that comes back from
  // a speech recogniser in a different case must still resolve. Otherwise the
  // agent asks, is answered, and blocks itself anyway — the original bug, one
  // layer further down.
  const task = admittedTask();
  const admission = admitUserValue('Marseille', { count: 0, allowedValues: task.allowedValues });
  task.allowedValues.add(admission.normalized);

  const verdict = checkAction(
    { type: 'type', ref: '1', text: 'MARSEILLE' },
    { elements: [element({ ref: '1', tag: 'input', label: 'Destination' })], task }
  );
  assert.strictEqual(verdict.verdict, 'allow', verdict.reason);
});

check('a dictated paragraph cannot become a sanctioned value', () => {
  const long = 'a'.repeat(MAX_USER_VALUE_CHARS + 1);
  const admission = admitUserValue(long, { count: 0 });
  assert.ok(!admission.admitted);
  assert.strictEqual(admission.reason, 'too_long');
});

check('the allowance cannot grow without bound over a long conversation', () => {
  const admission = admitUserValue('Nice', { count: MAX_USER_VALUES });
  assert.ok(!admission.admitted);
  assert.strictEqual(admission.reason, 'budget_exhausted');
});

check('an empty or whitespace answer authorises nothing', () => {
  // `checkAction` already refuses an empty value; this stops one being recorded
  // as a parameter, where it would reach the planner's prompt as noise.
  for (const value of ['', '   ', null, undefined]) {
    assert.ok(!admitUserValue(value, { count: 0 }).admitted, JSON.stringify(value));
  }
});

check('an already-typeable value does not spend the budget', () => {
  const task = admittedTask();
  // 'Paris' is one of the original parameters.
  const admission = admitUserValue('paris', { count: 0, allowedValues: task.allowedValues });
  assert.ok(!admission.admitted);
  assert.strictEqual(admission.reason, 'already_allowed');
});

check('widening what may be typed never widens what may be clicked', () => {
  // THE LIMIT THAT MATTERS MOST. A user can end up authorising the word
  // "payer" — they might be answering a question about a field that
  // legitimately contains it — and that must not make the pay button clickable.
  const task = admittedTask();
  const admission = admitUserValue('payer', { count: 0, allowedValues: task.allowedValues });
  assert.ok(admission.admitted);
  task.allowedValues.add(admission.normalized);

  const verdict = checkAction(
    { type: 'click', ref: '9' },
    { elements: [element({ ref: '9', tag: 'button', label: 'Payer maintenant' })], task }
  );
  assert.strictEqual(verdict.verdict, 'stop', 'a terminal button must still stop the agent');
});

check('a user value cannot unlock a sensitive field', () => {
  // No answer, no parameter and no confirmation makes the agent typing into a
  // password box acceptable. The widening is about WHAT, never about WHERE.
  const task = admittedTask();
  const admission = admitUserValue('hunter2', { count: 0, allowedValues: task.allowedValues });
  assert.ok(admission.admitted);
  task.allowedValues.add(admission.normalized);

  const verdict = checkAction(
    { type: 'type', ref: '3', text: 'hunter2' },
    {
      elements: [element({ ref: '3', tag: 'input', type: 'password', sensitive: true })],
      task,
    }
  );
  assert.strictEqual(verdict.verdict, 'block');
  assert.strictEqual(verdict.reason, 'sensitive_field');
});

check('a user value cannot unlock a forbidden action', () => {
  const task = admittedTask();
  const admission = admitUserValue('supprimer', { count: 0, allowedValues: task.allowedValues });
  assert.ok(admission.admitted);
  task.allowedValues.add(admission.normalized);

  const verdict = checkAction(
    { type: 'click', ref: '4' },
    { elements: [element({ ref: '4', tag: 'button', label: 'Supprimer mon compte' })], task }
  );
  assert.strictEqual(verdict.verdict, 'block');
  assert.strictEqual(verdict.reason, 'forbidden_action');
});

// --- openAndPick: a new verb must not be a new hole ------------------------
//
// tunisiebooking's destination field is a text input plus a rendered listbox,
// not a <select>. With only `select` available the planner reached for a `type`
// with no text to open it, the guard refused it, and the session died at step 0.
// `openAndPick` is that missing verb.
//
// It puts a value into the page, so it belongs to the same bound as `type` and
// `select`. Grouping it with `click` — which takes no value — would have made it
// the one verb that could place unauthorised text.

check('openAndPick is bound by the authorised values, exactly like type', () => {
  const task = admittedTask();
  const elements = [element({ ref: '7', tag: 'input', label: 'Où allez-vous ?' })];

  const allowed = checkAction(
    { type: 'openAndPick', ref: '7', value: 'Paris' },
    { elements, task }
  );
  assert.strictEqual(allowed.verdict, 'allow', allowed.reason);

  const refused = checkAction(
    { type: 'openAndPick', ref: '7', value: 'Marseille' },
    { elements, task }
  );
  assert.strictEqual(refused.verdict, 'block');
  assert.strictEqual(refused.reason, 'value_not_in_parameters');
});

check('openAndPick cannot fill a sensitive field', () => {
  const task = admittedTask();
  const verdict = checkAction(
    { type: 'openAndPick', ref: '3', value: 'Paris' },
    {
      elements: [element({ ref: '3', tag: 'input', type: 'password', sensitive: true })],
      task,
    }
  );
  assert.strictEqual(verdict.reason, 'sensitive_field');
});

check('openAndPick still stops at a terminal control', () => {
  // A listbox is not a pay button, but the guard order must not depend on that.
  const task = admittedTask();
  const verdict = checkAction(
    { type: 'openAndPick', ref: '9', value: 'Paris' },
    { elements: [element({ ref: '9', tag: 'button', label: 'Payer maintenant' })], task }
  );
  assert.notStrictEqual(verdict.verdict, 'allow');
});

check('openAndPick with no value is refused, not passed through', () => {
  const task = admittedTask();
  const verdict = checkAction(
    { type: 'openAndPick', ref: '7', value: '' },
    { elements: [element({ ref: '7', tag: 'input', label: 'Ville' })], task }
  );
  assert.strictEqual(verdict.verdict, 'block');
  assert.strictEqual(verdict.reason, 'empty_value');
});

check('openAndPick is a known action type', () => {
  // A verb the executor implements but the guard does not know is a verb that
  // gets blocked as unknown_action on every use.
  const { ACTION_TYPES } = require('../calculations/agentGuards');
  assert.ok(ACTION_TYPES.has('openAndPick'));
});

check('blocks Filtrer par Prix as sort target during sort subgoal', () => {
  const { isFakePriceSortTarget } = require('../calculations/agentGuards');
  const el = element({
    ref: '15',
    tag: 'button',
    label: 'Filtrer par Prix croissant',
  });
  assert.strictEqual(isFakePriceSortTarget(el), true);
  const task = admittedTask({
    target_site: 'boulanger.com',
    task_description: 'search_general',
    parameters: { query: 'aspirateur', sort: 'prix croissant' },
  });
  task.subGoals = [
    { order: 1, action: 'search', done: true },
    { order: 2, action: 'sort', done: false },
  ];
  const verdict = checkAction(
    { type: 'click', ref: '15', why: 'Filtrer par Prix croissant' },
    {
      elements: [el],
      task,
      currentSubGoal: '2:sort',
    }
  );
  assert.strictEqual(verdict.verdict, 'block');
  assert.strictEqual(verdict.reason, 'filter_label_not_sort_option');
});

check('allows Prix croissant radio even if why says filtrer', () => {
  // Boulanger sid 4iq6pc: vision picked correct ref 15 but why said "filtrer",
  // and the guard blocked the real sort radio. Element text only — never why.
  const { isFakePriceSortTarget } = require('../calculations/agentGuards');
  const el = element({
    ref: '15',
    tag: 'DIV',
    role: 'radio',
    label: 'Prix croissant',
  });
  assert.strictEqual(
    isFakePriceSortTarget(el, {
      why: "L'utilisateur a demandé de filtrer par prix croissant, et l'élément 15 correspond à 'Filtrer par Prix croissant'.",
    }),
    false
  );
  const task = admittedTask({
    target_site: 'boulanger.com',
    task_description: 'search_general',
    parameters: { query: 'aspirateur', sort: 'prix croissant' },
  });
  task.subGoals = [
    { order: 1, action: 'search', done: true },
    { order: 2, action: 'sort', done: false },
  ];
  const verdict = checkAction(
    {
      type: 'click',
      ref: '15',
      why: "L'utilisateur a demandé de filtrer par prix croissant, et l'élément 15 correspond à 'Filtrer par Prix croissant'.",
    },
    {
      elements: [el],
      task,
      currentSubGoal: '2:sort',
    }
  );
  assert.strictEqual(verdict.verdict, 'allow');
});

console.log(`\n${checks} checks passed`);
