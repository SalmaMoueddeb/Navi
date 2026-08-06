/**
 * NAVI — Python capability_registry ↔ mobile agentGuards parity.
 *
 * Run: node services/__manual__/registry_parity.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { KNOWN_TASK_TYPES, KNOWN_SITE_ALIASES } = require('../calculations/agentGuards');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const registryPath = path.join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  'backends',
  'Agent5',
  'capability_registry.py'
);

const source = fs.readFileSync(registryPath, 'utf8');

function extractPythonSet(name) {
  const match = source.match(new RegExp(`${name}\\s*=\\s*\\{([\\s\\S]*?)\\n\\}`));
  assert.ok(match, `${name} block in capability_registry.py`);
  const keys = [];
  for (const line of match[1].split('\n')) {
    const m = line.match(/^\s*["']([^"']+)["']\s*,?\s*(?:#.*)?$/);
    if (m) keys.push(m[1]);
  }
  return keys;
}

function extractPythonDictKeys(name) {
  const match = source.match(new RegExp(`${name}\\s*=\\s*\\{([\\s\\S]*?)\\n\\}`));
  assert.ok(match, `${name} block in capability_registry.py`);
  const keys = [];
  for (const line of match[1].split('\n')) {
    const m = line.match(/^\s*["']([^"']+)["']\s*:/);
    if (m) keys.push(m[1]);
  }
  return keys;
}

const pyTasks = extractPythonSet('KNOWN_TASK_TYPES');
const pyAliases = extractPythonDictKeys('KNOWN_SITE_ALIASES');

check('KNOWN_TASK_TYPES matches Python registry', () => {
  const js = [...KNOWN_TASK_TYPES].sort();
  const py = [...pyTasks].sort();
  assert.deepStrictEqual(js, py);
});

check('KNOWN_SITE_ALIASES matches Python registry', () => {
  const js = Object.keys(KNOWN_SITE_ALIASES).sort();
  const py = pyAliases.sort();
  assert.deepStrictEqual(js, py);
});

check('mytek alias resolves on device', () => {
  assert.strictEqual(KNOWN_SITE_ALIASES.mytek, 'mytek.tn');
});

console.log(`\n${checks} registry parity checks passed.`);
