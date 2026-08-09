/**
 * NAVI — what the user reads when a run ends.
 *
 * THE SENTENCE THIS FILE EXISTS FOR. Session ik21xh ended on `budget` and the
 * chat said:
 *
 *     « Navi a fait le maximum d'étapes prévues. La suite vous revient. »
 *
 * The user was looking at a page of Wikipedia results for "Rome wars" at the
 * time. The message is true and tells them nothing: it reports a step counter
 * to someone who asked a question about Rome. Worse, it does not say which part
 * of their request was left, so they cannot finish it by hand either.
 *
 * `transcriptFor` now takes what the run found and which step was outstanding.
 * These checks are behavioural — the existing `naviAgentStatus.check.js` greps
 * the source, which cannot tell a rendered sentence from a comment mentioning
 * the same words.
 *
 * Run: node services/__manual__/agentTranscript.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// The module is ESM (the app bundles it); this harness is CJS. Strip the export
// keywords and evaluate, so the assertions run against the real function rather
// than against a regex over its source.
const source = fs
  .readFileSync(path.join(__dirname, '../../constants/naviAgentStatus.js'), 'utf8')
  .replace(/^export\s+/gm, '');

const sandbox = { module: {}, exports: {} };
vm.createContext(sandbox);
vm.runInContext(`${source}\n;module.exports = { transcriptFor };`, sandbox);
const { transcriptFor } = sandbox.module.exports;

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const WIKI_FINDINGS = [
  { title: 'History of Rome', snippet: 'wars & conquest' },
  { title: 'Roman–Persian wars', snippet: '' },
];

const WIKI_GOALS = [
  { order: 1, action: 'navigate', what: 'ouvrir Wikipedia', done: true },
  { order: 2, action: 'search', what: 'chercher Rome wars', done: true },
  { order: 3, action: 'open_result', what: 'ouvrir le premier lien', done: false },
];

// --- the regression ---------------------------------------------------------

check('THE ik21xh MESSAGE: budget names what was found and what was left', () => {
  const text = transcriptFor('budget', {
    site: 'en.wikipedia.org',
    hadProgress: true,
    findings: WIKI_FINDINGS,
    subGoals: WIKI_GOALS,
  });

  assert.ok(text.includes('History of Rome'), 'names what is on screen');
  assert.ok(text.includes('ouvrir le premier lien'), 'names the step left undone');
  assert.ok(
    !text.includes("maximum d'étapes"),
    'no longer reports a step counter to someone looking at results'
  );
});

check('only the FIRST outstanding step is named', () => {
  const text = transcriptFor('budget', {
    site: 'x.com',
    hadProgress: true,
    subGoals: [
      { order: 1, action: 'search', what: 'chercher un aspirateur', done: true },
      { order: 2, action: 'filter', what: 'filtrer sous 300€', done: false },
      { order: 3, action: 'sort', what: 'trier par prix', done: false },
    ],
  });

  assert.ok(text.includes('filtrer sous 300€'));
  assert.ok(!text.includes('trier par prix'), 'a list of everything left reads as a failure report');
});

check('at most two findings are named', () => {
  const text = transcriptFor('done', {
    site: 'x.com',
    findings: [
      { title: 'un' },
      { title: 'deux' },
      { title: 'trois' },
      { title: 'quatre' },
    ],
  });
  assert.ok(text.includes('un') && text.includes('deux'));
  assert.ok(!text.includes('trois'), 'a spoken sentence cannot carry four titles');
});

// --- nothing to add must change nothing -------------------------------------

check('with no findings and no steps, the old wording is unchanged', () => {
  const before =
    "J'ai avancé sur en.wikipedia.org — la page devrait déjà montrer le résultat. " +
    "Je n'ai pas pu aller plus loin tout seul. Que voulez-vous faire ensuite ?";
  const text = transcriptFor('budget', { site: 'en.wikipedia.org', hadProgress: true });

  assert.strictEqual(text, before);
});

check('a cold failure still says so, and still names the missing step', () => {
  const text = transcriptFor('budget', {
    site: 'en.wikipedia.org',
    hadProgress: false,
    subGoals: WIKI_GOALS,
  });

  assert.ok(text.includes("Je n'ai pas pu finir cette étape"));
  assert.ok(text.includes('ouvrir le premier lien'));
  // Nothing was achieved, so nothing may be claimed as found.
  assert.ok(!text.includes("J'ai trouvé"));
});

check('done names the result when there is one', () => {
  const text = transcriptFor('done', { site: 'en.wikipedia.org', findings: WIKI_FINDINGS });
  assert.ok(text.includes('History of Rome'));
  assert.ok(
    text.includes('explique une partie de cette page'),
    'offers explain after the digest'
  );
});

check('all steps done means nothing is reported as outstanding', () => {
  const finished = WIKI_GOALS.map((goal) => ({ ...goal, done: true }));
  const text = transcriptFor('done', { site: 'en.wikipedia.org', subGoals: finished });
  assert.ok(!text.includes('Il restait'));
});

// --- hostile / absent input --------------------------------------------------

check('garbage findings and steps never throw and never invent', () => {
  for (const bad of [null, undefined, 'nope', 42, [], [null], [{}], [{ title: '   ' }]]) {
    const text = transcriptFor('budget', {
      site: 'x.com',
      hadProgress: true,
      findings: bad,
      subGoals: bad,
    });
    assert.ok(typeof text === 'string' && text.length > 0, JSON.stringify(bad));
    assert.ok(!text.includes("J'ai trouvé «  »"), 'no empty quotes');
    assert.ok(!text.includes('undefined'), JSON.stringify(bad));
  }
});

check('stopped is still silent', () => {
  // The user pressed "Reprendre la main". Narrating that back is noise.
  assert.strictEqual(transcriptFor('stopped', { site: 'x.com', findings: WIKI_FINDINGS }), null);
});

console.log(`\n${checks} checks passed.`);
