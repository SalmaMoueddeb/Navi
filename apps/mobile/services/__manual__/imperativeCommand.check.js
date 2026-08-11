/**
 * Run: node services/__manual__/imperativeCommand.check.js
 */

const assert = require('assert');
const { detectImperativeCommand } = require('../calculations/imperativeCommand');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('click verbs are recognised, accents or not', () => {
  for (const text of [
    'clique sur le premier lien',
    'Cliquez sur le premier lien',
    'clic sur le produit',
    'appuie sur le bouton',
    'ouvre le premier résultat',
    'ouvrez le lien',
  ]) {
    assert.strictEqual(detectImperativeCommand(text), 'click', text);
  }
});

check('scroll verbs are recognised', () => {
  assert.strictEqual(detectImperativeCommand('défile vers le bas'), 'scroll');
  assert.strictEqual(detectImperativeCommand('scroll down'), 'scroll');
  assert.strictEqual(detectImperativeCommand('descends un peu'), 'scroll');
});

check('back verbs are recognised', () => {
  assert.strictEqual(detectImperativeCommand('reviens en arrière'), 'back');
  assert.strictEqual(detectImperativeCommand('retourne à la page précédente'), 'back');
});

check('a real search sentence is not an imperative command', () => {
  for (const text of [
    'cherche un pc gamer',
    'aspirateur robot',
    'trouve-moi un vol pour Paris',
    'filtre selon le prix',
    'marque Beko',
  ]) {
    assert.strictEqual(detectImperativeCommand(text), null, text);
  }
});

check('"va sur"/"aller" is a different decision and is not caught here', () => {
  // NAVIGATION_WORDS (agent5.py) already owns "go to a site" — this file
  // must not duplicate or shadow that decision.
  assert.strictEqual(detectImperativeCommand('va sur le site'), null);
  assert.strictEqual(detectImperativeCommand('aller sur amazon.fr'), null);
});

check('the verb must be the FIRST word, not merely present', () => {
  // "je veux ouvrir le menu" names an intent, not a command directed at
  // Navi right now — only a sentence that actually opens with the verb is
  // unambiguous enough to withhold authorisation over.
  assert.strictEqual(detectImperativeCommand('je veux cliquer sur le premier'), null);
});

check('garbage input never throws', () => {
  for (const bad of [null, undefined, '', '   ', 42, {}]) {
    assert.strictEqual(detectImperativeCommand(bad), null, JSON.stringify(bad));
  }
});

console.log(`\n${checks} checks passed`);
