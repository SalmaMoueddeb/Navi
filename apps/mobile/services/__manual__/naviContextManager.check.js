/**
 * Run: node services/__manual__/naviContextManager.check.js
 */

const assert = require('assert');
const {
  getNaviContextManager,
  resetNaviContext,
} = require('../NaviContextManager');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

resetNaviContext();
const ctx = getNaviContextManager();
ctx.reset();

check('empty context has no recent results', () => {
  assert.equal(ctx.hasRecentResults(), false);
  assert.equal(ctx.getContextForPrompt(), '');
});

check('after search, prompt mentions the query', () => {
  ctx.updateAfterSearch(
    'smartphone',
    [
      { name: 'A', price: 100, brand: 'Samsung' },
      { name: 'B', price: 200, brand: 'Apple' },
    ],
    'boulanger.com'
  );
  assert.equal(ctx.hasRecentResults(), true);
  const prompt = ctx.getContextForPrompt();
  assert.ok(prompt.includes('smartphone'));
  assert.ok(prompt.includes('2 produits'));
  assert.ok(prompt.includes('NOUVEAU site'));
});

check('payload is wire-shaped', () => {
  const payload = ctx.getContextPayload();
  assert.equal(payload.last_query, 'smartphone');
  assert.equal(payload.results_count, 2);
  assert.ok(payload.summary);
});

check('filter updates applied filters', () => {
  ctx.updateAfterFilter({ maxPrice: 150, sort: 'price_asc' }, [
    { name: 'A', price: 100 },
  ]);
  assert.equal(ctx.getLastResults().length, 1);
  assert.equal(ctx.currentContext.lastAction, 'filter');
});

console.log(`\n${checks} checks passed`);
