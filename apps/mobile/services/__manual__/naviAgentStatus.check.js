/**
 * Run: node services/__manual__/naviAgentStatus.check.js
 *
 * Source-level check (ESM module) — soft stuck copy after progress.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.join(__dirname, '../../constants/naviAgentStatus.js'),
  'utf8'
);

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('stuck/budget softens when hadProgress', () => {
  assert.ok(source.includes('hadProgress'));
  assert.ok(source.includes("J'ai avancé"));
  assert.ok(source.includes('la page devrait déjà montrer le résultat'));
});

check('cold stuck still uses finir cette étape', () => {
  assert.ok(source.includes("Je n'ai pas pu finir cette étape"));
});

check('error softens when hadProgress', () => {
  assert.ok(source.includes('mais cette étape a rencontré un problème'));
});

console.log(`\n${checks} checks passed`);
