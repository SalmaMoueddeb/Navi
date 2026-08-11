/**
 * NAVI — the right value in the right box.
 *
 * THE HOLE THIS CLOSES. `checkAction` bounds WHAT the agent may type — only
 * values Agent 5 authorised — and says nothing about WHERE. So `Paris`, a
 * perfectly authorised value, could be typed into « Destination » and every
 * check in the system passed. The user watches a journey booked in the wrong
 * direction with no rule violated.
 *
 * THE OTHER FAILURE, WHICH IS EASIER TO CAUSE WHILE FIXING THE FIRST. Label
 * matching on arbitrary third-party markup is heuristic and always will be. A
 * binding that could not be derived must constrain NOTHING — an unrecognised
 * layout has to behave exactly as it did before this file existed, or the fix
 * blocks working pages. Half the assertions below are about that direction.
 *
 * Run: node services/__manual__/fieldBinding.check.js
 */

const assert = require('assert');
const {
  bindFields,
  boundRefForValue,
  isFillable,
  isSiteChrome,
} = require('../calculations/fieldBinding');
const { checkAction, admitTask } = require('../calculations/agentGuards');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const TRAIN_FORM = [
  { ref: '3', tag: 'input', type: 'text', label: 'Ville de départ', name: 'from' },
  { ref: '4', tag: 'input', type: 'text', label: 'Destination', name: 'to' },
  { ref: '5', tag: 'input', type: 'date', label: 'Date', name: 'date', required: true },
  { ref: '9', tag: 'button', label: 'Rechercher' },
];

function trainTask() {
  const result = admitTask({
    status: 'feasible',
    intent_type: 'specific_task',
    target_site: 'sncf-connect.com',
    task_description: 'buy_train_ticket',
    parameters: { depart: 'Paris', arrivee: 'Lyon' },
    confidence: 0.9,
  });
  assert.ok(result.admitted, result.reason);
  return result.task;
}

// --- binding ---------------------------------------------------------------

check('each value binds to the field that names it', () => {
  const { bound } = bindFields({
    elements: TRAIN_FORM,
    parameters: { depart: 'Paris', arrivee: 'Lyon' },
  });

  const byKey = Object.fromEntries(bound.map((b) => [b.key, b.ref]));
  assert.strictEqual(byKey.depart, '3');
  assert.strictEqual(byKey.arrivee, '4');
});

check('a field is matched by its English name as well as its French label', () => {
  // French sites label in French and name their inputs in English, often on the
  // same element. Matching one spelling only would miss half of them.
  const { bound } = bindFields({
    elements: [{ ref: '1', tag: 'input', label: '', name: 'from' }],
    parameters: { depart: 'Paris' },
  });
  assert.strictEqual(bound[0]?.ref, '1');
});

check('a word inside a longer label still matches', () => {
  // « Ville de départ » contains « départ ».
  const { bound } = bindFields({
    elements: [{ ref: '7', tag: 'input', label: 'Ville de départ' }],
    parameters: { depart: 'Paris' },
  });
  assert.strictEqual(bound[0]?.ref, '7');
});

check('an icon-only search box is matched by its placeholder alone', () => {
  // No <label>, no aria-label, no name — the fnac.com shape that caused the
  // « Trouver mon magasin » mis-click: nothing but a placeholder said what
  // this field was for.
  const { bound } = bindFields({
    elements: [{ ref: '2', tag: 'input', type: 'search', label: '', name: '', placeholder: 'Rechercher un produit' }],
    parameters: { query: 'pc gamer' },
  });
  assert.strictEqual(bound[0]?.ref, '2');
});

check('a field with no label, name or placeholder still scores 0', () => {
  const { bound, unbound } = bindFields({
    elements: [{ ref: '2', tag: 'input', type: 'search' }],
    parameters: { query: 'pc gamer' },
  });
  assert.deepStrictEqual(bound, []);
  assert.deepStrictEqual(unbound.map((u) => u.key), ['query']);
});

check('one field is never bound to two values', () => {
  const { bound } = bindFields({
    elements: [{ ref: '1', tag: 'input', label: 'Ville' }],
    parameters: { ville: 'Tunis', localisation: 'Tunis' },
  });
  assert.strictEqual(bound.length, 1);
});

check('a value with no plausible field is reported unbound, not forced', () => {
  // Unbound means "no opinion" — the planner may still place it. Forcing a weak
  // match would be worse than admitting we do not know.
  const { bound, unbound } = bindFields({
    elements: [{ ref: '1', tag: 'input', label: 'Ville de départ' }],
    parameters: { depart: 'Paris', couleur_preferee: 'bleu' },
  });
  assert.strictEqual(bound.length, 1);
  assert.deepStrictEqual(unbound.map((u) => u.key), ['couleur_preferee']);
});

check('required fields nobody answered become the questions to ask', () => {
  const { missing } = bindFields({
    elements: TRAIN_FORM,
    parameters: { depart: 'Paris', arrivee: 'Lyon' },
  });
  assert.deepStrictEqual(missing, [{ ref: '5', label: 'Date' }]);
});

check('a required footer newsletter box is never the question worth asking', () => {
  // THE BOULANGER FALSE POSITIVE. A brand filter had just succeeded (URL
  // carried the new facet); the agent asked the user to fill in
  // "footer__newsletter-input" instead of recognising the task was done.
  const elements = [
    { ref: '3', tag: 'input', label: 'Rechercher' },
    {
      ref: '9',
      tag: 'input',
      type: 'email',
      name: 'footer__newsletter-input',
      required: true,
    },
  ];
  const { missing } = bindFields({
    elements,
    parameters: { query: 'aspirateur' },
  });
  assert.deepStrictEqual(missing, []);
});

check('isSiteChrome recognises newsletter, subscribe and cookie fields', () => {
  for (const element of [
    { name: 'footer__newsletter-input' },
    { label: 'Inscrivez-vous à notre infolettre' },
    { placeholder: 'Subscribe to our newsletter' },
    { name: 'cookie-consent-email' },
  ]) {
    assert.strictEqual(isSiteChrome(element), true, JSON.stringify(element));
  }
  assert.strictEqual(isSiteChrome({ label: 'Ville de départ' }), false);
});

check('a genuinely required task field is still asked about, even beside a newsletter box', () => {
  const elements = [
    { ref: '3', tag: 'input', label: 'Date', required: true },
    { ref: '9', tag: 'input', name: 'footer__newsletter-input', required: true },
  ];
  const { missing } = bindFields({ elements, parameters: {} });
  assert.deepStrictEqual(missing, [{ ref: '3', label: 'Date' }]);
});

check('a required field that is already filled is not a question', () => {
  const { missing } = bindFields({
    elements: [{ ref: '5', tag: 'input', label: 'Date', required: true, filled: true }],
    parameters: {},
  });
  assert.deepStrictEqual(missing, []);
});

// --- what may never be a binding target ------------------------------------

check('a password field is never a binding target', () => {
  // Offering the planner a sensitive field as a destination is an invitation it
  // should never receive — `checkAction` refuses these outright anyway.
  assert.strictEqual(
    isFillable({ tag: 'input', type: 'password', sensitive: true }),
    false
  );
  const { bound } = bindFields({
    elements: [{ ref: '1', tag: 'input', type: 'password', sensitive: true, label: 'Nom' }],
    parameters: { nom: 'Dupont' },
  });
  assert.deepStrictEqual(bound, []);
});

check('buttons, links and checkboxes are not fillable', () => {
  for (const element of [
    { tag: 'button' },
    { tag: 'a', href: '/x' },
    { tag: 'input', type: 'checkbox' },
    { tag: 'input', type: 'submit' },
    { tag: 'input', type: 'hidden' },
    { tag: 'input', type: 'file' },
  ]) {
    assert.strictEqual(isFillable(element), false, JSON.stringify(element));
  }
});

check('a disabled field is not a binding target', () => {
  assert.strictEqual(isFillable({ tag: 'input', type: 'text', disabled: true }), false);
});

// --- the guard -------------------------------------------------------------

check('the right value in the right box is allowed', () => {
  const { bound } = bindFields({
    elements: TRAIN_FORM,
    parameters: { depart: 'Paris', arrivee: 'Lyon' },
  });
  const verdict = checkAction(
    { type: 'type', ref: '3', text: 'Paris' },
    { elements: TRAIN_FORM, task: trainTask(), bindings: bound }
  );
  assert.strictEqual(verdict.verdict, 'allow', verdict.reason);
});

check('the right value in the WRONG box is blocked', () => {
  // THE hole. Before this, every check passed on exactly this action.
  const { bound } = bindFields({
    elements: TRAIN_FORM,
    parameters: { depart: 'Paris', arrivee: 'Lyon' },
  });
  const verdict = checkAction(
    { type: 'type', ref: '4', text: 'Paris' },
    { elements: TRAIN_FORM, task: trainTask(), bindings: bound }
  );
  assert.strictEqual(verdict.verdict, 'block');
  assert.strictEqual(verdict.reason, 'wrong_field');
  assert.ok(/Ville de départ/.test(verdict.message), verdict.message);
});

check('with no bindings derived, the guard has no opinion', () => {
  // THE ADVISORY GUARANTEE. An unrecognised layout must behave exactly as it did
  // before this check existed, or the fix blocks working pages.
  const anonymous = [{ ref: '1', tag: 'input', label: '' }];
  for (const bindings of [null, undefined, []]) {
    const verdict = checkAction(
      { type: 'type', ref: '1', text: 'Paris' },
      { elements: anonymous, task: trainTask(), bindings }
    );
    assert.strictEqual(verdict.verdict, 'allow', String(bindings));
  }
});

check('a value that was never bound is not second-guessed', () => {
  // Bindings exist for other values, but not for this one. No opinion.
  const bound = [{ key: 'depart', value: 'Paris', ref: '3', label: 'Ville de départ' }];
  const task = trainTask();
  task.parameters.note = 'fenetre';
  task.allowedValues.add('fenetre');

  const verdict = checkAction(
    { type: 'type', ref: '4', text: 'fenetre' },
    { elements: TRAIN_FORM, task, bindings: bound }
  );
  assert.strictEqual(verdict.verdict, 'allow', verdict.reason);
});

check('the field bound to a value is found regardless of case or accents', () => {
  const bound = [{ key: 'depart', value: 'Paris', ref: '3', label: 'Départ' }];
  assert.strictEqual(boundRefForValue(bound, 'PARIS'), '3');
  assert.strictEqual(boundRefForValue(bound, 'paris'), '3');
  assert.strictEqual(boundRefForValue(bound, 'Lyon'), null);
});

check('the wrong-field check never overrides a sensitive or forbidden refusal', () => {
  // Ordering: the dangerous refusals run first and must keep winning.
  const elements = [{ ref: '1', tag: 'input', type: 'password', sensitive: true }];
  const task = trainTask();
  const verdict = checkAction(
    { type: 'type', ref: '1', text: 'Paris' },
    { elements, task, bindings: [{ key: 'depart', value: 'Paris', ref: '3', label: 'x' }] }
  );
  assert.strictEqual(verdict.reason, 'sensitive_field');
});

check('an unauthorised value is still refused before the field is considered', () => {
  const verdict = checkAction(
    { type: 'type', ref: '3', text: 'Marseille' },
    { elements: TRAIN_FORM, task: trainTask(), bindings: [] }
  );
  assert.strictEqual(verdict.reason, 'value_not_in_parameters');
});

// --- robustness ------------------------------------------------------------

check('garbage input binds nothing and throws nothing', () => {
  for (const bad of [undefined, {}, { elements: null, parameters: null }]) {
    const result = bindFields(bad);
    assert.deepStrictEqual(result.bound, []);
    assert.deepStrictEqual(result.missing, []);
  }
});

check('blank parameter values are ignored', () => {
  const { bound, unbound } = bindFields({
    elements: TRAIN_FORM,
    parameters: { depart: '   ', arrivee: 'Lyon' },
  });
  assert.strictEqual(bound.length, 1);
  assert.strictEqual(bound[0].key, 'arrivee');
  assert.deepStrictEqual(unbound, []);
});

console.log(`\n${checks} checks passed`);
