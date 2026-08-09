/**
 * NAVI — profile/me capabilities must reach presentationFor.
 *
 * Run: node services/__manual__/profileCapabilitiesSeed.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { presentationFor } = require('../calculations/contentPresentation');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

// Minimal mirror of NaviUserStateAgent.seedCapabilities / getLastCapabilities.
function makeSeedAgent() {
  let lastSyncedCapabilities = [];
  return {
    seedCapabilities(capabilities) {
      if (!Array.isArray(capabilities) || capabilities.length === 0) return;
      lastSyncedCapabilities = capabilities;
    },
    getLastCapabilities() {
      return Array.isArray(lastSyncedCapabilities) ? lastSyncedCapabilities : [];
    },
  };
}

check('seedCapabilities fills getLastCapabilities', () => {
  const agent = makeSeedAgent();
  assert.deepStrictEqual(agent.getLastCapabilities(), []);
  const rows = [{ name: 'reading_comfort', value: 0.3, trend: 'stable' }];
  agent.seedCapabilities(rows);
  assert.strictEqual(agent.getLastCapabilities().length, 1);
  assert.strictEqual(agent.getLastCapabilities()[0].name, 'reading_comfort');
});

check('seeded capabilities drive presentationFor fontFamily', () => {
  const agent = makeSeedAgent();
  agent.seedCapabilities([{ name: 'reading_comfort', value: 0.3 }]);
  const p = presentationFor({ capabilities: agent.getLastCapabilities() });
  assert.strictEqual(p.fontFamily, 'dyslexia');
});

check('applyServerProfile seeds when profile has capabilities (source contract)', () => {
  const src = fs.readFileSync(
    path.join(__dirname, '../../lib/NaviAdaptationProvider.js'),
    'utf8'
  );
  assert.ok(src.includes('seedCapabilities?.(profile.capabilities)'), 'seed on profile/me');
  assert.ok(
    src.includes('setCapabilitiesTick((n) => n + 1)'),
    'tick after seed so tokens refresh'
  );
});

check('NaviUserStateAgent source keeps seed contract', () => {
  const src = fs.readFileSync(path.join(__dirname, '../NaviUserStateAgent.js'), 'utf8');
  assert.ok(src.includes('seedCapabilities(capabilities)'), 'seed method exists');
  assert.ok(src.includes('_lastSyncedCapabilities = capabilities'), 'stores synced rows');
});

console.log(`\n${checks} checks passed.`);
