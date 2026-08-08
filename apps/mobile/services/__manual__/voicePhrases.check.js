/**
 * NAVI — « arrête la vidéo » is not « arrête ».
 *
 * WHAT WAS WRONG. One `STOP_PHRASES` list held two different meanings — "stop
 * listening" and "I've finished my sentence" — and `isStopPhrase` matched with
 * `startsWith` / `includes`. Every row in the first table below was a normal
 * thing to say to a browser assistant, and all of them ended the session:
 *
 *   « arrête la vidéo »              stop word + direct object
 *   « mets en pause la vidéo »       stop word + direct object
 *   « cherche un hôtel, c'est tout » a command with a spoken full stop
 *
 * And the wake path fired on `ravi`, one edit from `navi`, so « ravi de te
 * voir » — said to somebody else in the room — started a listening session.
 *
 * Run: node services/__manual__/voicePhrases.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// ESM module, CJS harness: strip the export keywords and evaluate, so these run
// against the real functions rather than a regex over their source.
const source = fs
  .readFileSync(path.join(__dirname, '../voice/phrases.js'), 'utf8')
  .replace(/^export\s+/gm, '');

const sandbox = { module: {}, exports: {}, console };
vm.createContext(sandbox);
vm.runInContext(
  `${source}\n;module.exports = { classifyUtterance, isStopPhrase, matchesWakePhrase, shouldTriggerWake, looksUnfinished, isAdaptVoiceCommand, isExplainVoiceCommand };`,
  sandbox
);
const {
  classifyUtterance,
  isStopPhrase,
  matchesWakePhrase,
  looksUnfinished,
  isAdaptVoiceCommand,
  isExplainVoiceCommand,
} = sandbox.module.exports;

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

// --- the four utterances that used to be swallowed --------------------------

const SWALLOWED = [
  ['arrête la vidéo', 'arrête la vidéo'],
  ['mets en pause la vidéo', 'mets en pause la vidéo'],
  ['stoppe le téléchargement', 'stoppe le téléchargement'],
  ['arrête le son de la page', 'arrête le son de la page'],
];

check('a stop word with a direct object is a command, not a goodbye', () => {
  for (const [said, expected] of SWALLOWED) {
    const out = classifyUtterance(said);
    assert.strictEqual(out.kind, 'command', said);
    assert.strictEqual(out.command, expected, said);
  }
});

check('a bare stop word still ends the session', () => {
  for (const said of ['arrête', 'stop', 'tais-toi', 'au revoir', 'ça suffit', 'chut']) {
    assert.strictEqual(classifyUtterance(said).kind, 'end_session', said);
  }
});

check('politeness around a stop word does not hide it', () => {
  for (const said of ['stp arrête', 'arrête merci', 'ok arrête stp', 'navi arrête']) {
    assert.strictEqual(classifyUtterance(said).kind, 'end_session', said);
  }
});

// --- "I have finished speaking" is not "stop listening" ---------------------

check('THE LOST QUERY: a trailing « c\'est tout » submits, it does not quit', () => {
  const out = classifyUtterance("cherche un hôtel à Tunis, c'est tout");
  assert.strictEqual(out.kind, 'end_turn');
  assert.strictEqual(out.command, 'cherche un hôtel à Tunis', 'the query must survive');
});

check('an end-of-turn phrase on its own carries no command', () => {
  for (const said of ["c'est tout", "j'ai fini", 'voilà', 'envoie']) {
    const out = classifyUtterance(said);
    assert.strictEqual(out.kind, 'end_turn', said);
    assert.strictEqual(out.command, '', said);
  }
});

check('ASR mishearings of « c\'est tout » are caught', () => {
  for (const said of ['si tous', 'si tout', 'ces tout']) {
    assert.strictEqual(classifyUtterance(said).kind, 'end_turn', said);
  }
});

check('a command that merely contains "tout" is untouched', () => {
  const out = classifyUtterance('montre-moi tout le catalogue');
  assert.strictEqual(out.kind, 'command');
  assert.strictEqual(out.command, 'montre-moi tout le catalogue');
});

// --- fuzzy, like the wake path always had -----------------------------------

check('a one-letter STT slip still ends the session', () => {
  // `matchesWakePhrase` has had Levenshtein <= 1 since the start; the stop path
  // had none, so a single dropped letter was dispatched as a web command.
  for (const said of ['areter', 'arrete', 'stoppe']) {
    assert.strictEqual(classifyUtterance(said).kind, 'end_session', said);
  }
});

check('fuzziness does not reach short words', () => {
  // « stop » vs « step » is one edit and two different intentions.
  assert.notStrictEqual(classifyUtterance('step').kind, 'end_session');
});

// --- the wake word ----------------------------------------------------------

check('THE FALSE WAKE: « ravi de te voir » does not wake Navi', () => {
  assert.strictEqual(matchesWakePhrase('ravi de te voir'), false);
});

check('other ordinary words one edit from navi are ignored', () => {
  for (const said of ['avis de passage', 'il est ravi', 'nazi', 'la navette']) {
    assert.strictEqual(matchesWakePhrase(said), false, said);
  }
});

check('real wake forms still work', () => {
  for (const said of [
    'hey navi',
    'navi',
    'ok navi ouvre wikipedia',
    'navie',
    'navy',
    'hey navie tu es là',
  ]) {
    assert.strictEqual(matchesWakePhrase(said), true, said);
  }
});

check('French ASR mispronunciations of Navi wake', () => {
  for (const said of ['mavi', 'ma vie', 'nahvi', 'narvi', 'nawi', 'hey mavi', 'ok mavi']) {
    assert.strictEqual(matchesWakePhrase(said), true, said);
  }
});

check('short la vie alone wakes; long la vie sentence does not', () => {
  assert.strictEqual(matchesWakePhrase('la vie'), true);
  assert.strictEqual(matchesWakePhrase("c'est la vie mon ami"), false);
});

check('bare ecoute does not wake', () => {
  assert.strictEqual(matchesWakePhrase('ecoute'), false);
  assert.strictEqual(matchesWakePhrase('écoute'), false);
});

// --- the deprecated shim ----------------------------------------------------

check('isStopPhrase still answers only the first question', () => {
  assert.strictEqual(isStopPhrase('arrête'), true);
  assert.strictEqual(isStopPhrase('arrête la vidéo'), false, 'the whole point');
  assert.strictEqual(isStopPhrase("c'est tout"), false, 'that is end_turn, not end_session');
});

check('garbage never throws', () => {
  for (const bad of [null, undefined, '', '   ', 42, {}]) {
    const out = classifyUtterance(bad);
    assert.ok(['command', 'end_turn', 'end_session'].includes(out.kind));
    assert.strictEqual(typeof out.command, 'string');
  }
});

// --- end of utterance: cut off mid-sentence ---------------------------------
//
// A fixed trailing-silence timer cannot tell "finished" from "thinking", and
// the user this app exists for is the one most likely to pause mid-clause.
// Settling on « cherche un aspirateur sur » sends half a request; they start
// again, and the app feels slow rather than hasty.

check('a sentence ending on a function word is unfinished', () => {
  for (const partial of [
    'cherche un aspirateur sur',
    'ouvre le site de',
    'je voudrais un hotel a',
    'montre moi les prix et',
    'va sur boulanger puis',
  ]) {
    assert.strictEqual(looksUnfinished(partial), true, partial);
  }
});

check('a trailing comma means more is coming', () => {
  assert.strictEqual(looksUnfinished('cherche un hotel,'), true);
});

check('a complete sentence is not extended', () => {
  for (const done of [
    'cherche un aspirateur',
    'ouvre wikipedia',
    'montre moi les resultats',
  ]) {
    assert.strictEqual(looksUnfinished(done), false, done);
  }
});

check('a one-word command is never treated as dangling', () => {
  // « stop », « oui », « non » end on short words that are also function words.
  for (const single of ['stop', 'oui', 'non', 'a']) {
    assert.strictEqual(looksUnfinished(single), false, single);
  }
});

check('nothing heard is not "unfinished"', () => {
  for (const empty of ['', '   ', null, undefined]) {
    assert.strictEqual(looksUnfinished(empty), false, JSON.stringify(empty));
  }
});

check('voice « adapter » triggers adapt, not Agent 5', () => {
  for (const said of ['adapter', 'adapte', 'adapte la page', 'mode lecture', 'Adapter stp']) {
    assert.strictEqual(isAdaptVoiceCommand(said), 'adapt', said);
  }
});

check('voice « rétablir » triggers restore', () => {
  for (const said of ['rétablir', 'retablir la page', 'page normale', "annule l'adaptation"]) {
    assert.strictEqual(isAdaptVoiceCommand(said), 'restore', said);
  }
});

check('« adapter le panier » is not a bare adapt command', () => {
  assert.strictEqual(isAdaptVoiceCommand('adapter le panier'), null);
});

check('voice « explique-moi » triggers explain', () => {
  for (const said of [
    'explique',
    'explique-moi',
    'explique moi simplement',
    'résume simplement',
    'résumer',
    'résumer la page',
    'fais un résumé',
    'plus simplement',
  ]) {
    assert.strictEqual(isExplainVoiceCommand(said), true, said);
  }
});

check('« explique le prélèvement » is not a bare explain command', () => {
  assert.strictEqual(isExplainVoiceCommand('explique le prélèvement à la source'), false);
});

console.log(`\n${checks} checks passed.`);
