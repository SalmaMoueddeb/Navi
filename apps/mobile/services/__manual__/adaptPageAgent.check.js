/**
 * NAVI — Agent 6 client path + adaptation/agent gate.
 *
 * Run: node services/__manual__/adaptPageAgent.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const {
  shouldBlockAdaptation,
  setAgentRunning,
  setAdaptationHiddenSelectors,
  adaptationStateForPlan,
} = require('../adaptationAgentGate');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

// Load pure exports from NaviPageAdaptation (ESM) via vm harness.
function stripEsmImports(src) {
  return src.replace(/^import\s+[\s\S]*?;\s*/gm, '').replace(/^export\s+/gm, '');
}

const adaptSrc = stripEsmImports(
  fs.readFileSync(path.join(__dirname, '../NaviPageAdaptation.js'), 'utf8')
);

const adaptBox = { module: {}, exports: {} };
vm.createContext(adaptBox);
vm.runInContext(
  `${adaptSrc}
;module.exports = {
  profileHashFor,
  mergePageHides,
  originOf,
};`,
  adaptBox
);
const { profileHashFor, mergePageHides, originOf } = adaptBox.module.exports;

check('shouldBlockAdaptation blocks while agent runs', () => {
  setAgentRunning(true);
  const gate = shouldBlockAdaptation();
  assert.strictEqual(gate.blocked, true);
  assert.strictEqual(gate.reason, 'agent_running');
  setAgentRunning(false);
  assert.strictEqual(shouldBlockAdaptation().blocked, false);
});

check('adaptationStateForPlan reports hidden selectors', () => {
  setAdaptationHiddenSelectors(['#didomi-host', '.cookie']);
  const state = adaptationStateForPlan();
  assert.strictEqual(state.adaptation_active, true);
  assert.deepStrictEqual(state.hidden_selectors, ['#didomi-host', '.cookie']);
  setAdaptationHiddenSelectors([]);
  assert.strictEqual(adaptationStateForPlan().adaptation_active, false);
});

check('profileHashFor changes when capabilities change', () => {
  const tokens = { fontScale: 1.2, minTouchTarget: 44, highContrast: false, reduceMotion: false };
  const empty = profileHashFor(tokens, []);
  const withCap = profileHashFor(tokens, [{ name: 'reading_comfort', value: 0.31 }]);
  assert.notStrictEqual(empty, withCap);
  assert.ok(withCap.includes('reading_comfort'));
});

check('mergePageHides unions deterministic first and caps at 40', () => {
  const merged = mergePageHides(['#a', '#b'], {
    elementsToHideSelectors: ['#b', '#c'],
    simplifiedSummary: 'x',
  });
  const hides = merged.elementsToHideSelectors;
  assert.strictEqual(hides.length, 3);
  assert.strictEqual(hides[0], '#a');
  assert.strictEqual(hides[1], '#b');
  assert.strictEqual(hides[2], '#c');
  const many = mergePageHides(
    Array.from({ length: 30 }, (_, i) => `#d${i}`),
    { elementsToHideSelectors: Array.from({ length: 30 }, (_, i) => `#m${i}`) }
  );
  assert.strictEqual(many.elementsToHideSelectors.length, 40);
});

check('originOf normalises host', () => {
  assert.strictEqual(originOf('https://www.fnac.com/magasins'), 'www.fnac.com');
  assert.strictEqual(originOf(''), '');
});

check('adaptPage omits empty capabilities from POST body', () => {
  const src = fs.readFileSync(path.join(__dirname, '../NaviPageAdaptation.js'), 'utf8');
  assert.ok(src.includes('if (clientCaps.length)'), 'omit empty client capabilities');
  assert.ok(src.includes('body.capabilities = clientCaps'), 'only send when non-empty');
  assert.ok(!src.includes('capabilities: (opts.capabilities || []).slice'), 'old always-send removed');
});

check('web.py keeps DB capabilities when client sends empty list', () => {
  const src = fs.readFileSync(
    path.join(__dirname, '../../../../backends/routers/web.py'),
    'utf8'
  );
  assert.ok(
    /if payload\.capabilities:/.test(src),
    'server only overrides when client list is non-empty'
  );
  assert.ok(
    !/if payload\.capabilities is not None:/.test(src),
    'must not treat [] as an override'
  );
});

console.log(`\n${checks} checks passed.`);
