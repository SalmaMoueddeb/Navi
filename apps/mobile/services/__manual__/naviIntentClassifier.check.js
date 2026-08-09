/**
 * Run: node services/__manual__/naviIntentClassifier.check.js
 *
 * THE BUG. Voice heard « va sur Fnac et chercher un PC gamer » but
 * interpretCommand returned navigate-first and _layout rewrote the turn to
 * « Va sur https://fnac.com », so Agent5 never saw the query.
 */

const assert = require('assert');

async function load() {
  // Metro uses ES modules; Node check loads via dynamic import when possible.
  try {
    return await import('../naviIntentClassifier.js');
  } catch {
    // Babel/Expo may leave CJS interop — require after stripping export.
    const path = require('path');
    const fs = require('fs');
    const src = fs.readFileSync(
      path.join(__dirname, '../naviIntentClassifier.js'),
      'utf8'
    );
    const cjs = src
      .replace(/export const /g, 'const ')
      .replace(/export function /g, 'function ')
      .replace(
        /export \{([^}]+)\};?/g,
        (_m, names) =>
          `module.exports = { ${names
            .split(',')
            .map((n) => n.trim())
            .filter(Boolean)
            .join(', ')} };`
      );
    // Append exports for named exports that were `export function`
    const appended = `${cjs}
module.exports = {
  INTENTS,
  classifyIntent,
  extractEntities,
  interpretCommand,
  isCompoundBrowseUtterance,
  ...(typeof module.exports === 'object' && module.exports ? module.exports : {}),
};
`;
    const Module = require('module');
    const m = new Module();
    m._compile(appended, 'naviIntentClassifier.check-load.js');
    return m.exports;
  }
}

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

(async () => {
  const {
    interpretCommand,
    isCompoundBrowseUtterance,
    classifyIntent,
    INTENTS,
  } = await load();

  const compound =
    'va sur le site web Fnac.com et chercher un PC gamer et puis filtrer selon le prix';

  check('compound browse detected', () => {
    assert.strictEqual(isCompoundBrowseUtterance(compound), true);
  });

  check('pure navigate is not compound', () => {
    assert.strictEqual(isCompoundBrowseUtterance('va sur fnac.com'), false);
  });

  check('compound does not emit navigate shortcut action', () => {
    const out = interpretCommand(compound);
    assert.ok(out.compound || out.intent === INTENTS.SEARCH);
    assert.strictEqual(out.action, null);
  });

  check('pure navigate still builds navigate action', () => {
    const out = interpretCommand('va sur fnac.com');
    assert.ok(out.action);
    assert.strictEqual(out.action.type, 'navigate');
    assert.ok(/fnac\.com/i.test(out.action.url));
  });

  check('classifyIntent prefers search on compound', () => {
    const out = classifyIntent(compound);
    assert.strictEqual(out.intent, INTENTS.SEARCH);
    assert.strictEqual(out.compound, true);
  });

  console.log(`\n${checks} checks passed`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
