/**
 * Run: node services/__manual__/productFilters.check.js
 */

const assert = require('assert');
const {
  parseFilterCommand,
  applyProductFilters,
  productsFromResultSample,
  sortByPrice,
} = require('../calculations/productFilters');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const SAMPLE = [
  { name: 'A', price: 100, brand: 'Samsung', rating: 4.2 },
  { name: 'B', price: 250, brand: 'Apple', rating: 4.8 },
  { name: 'C', price: 80, brand: 'Xiaomi', rating: 3.9 },
];

check('moins cher sorts ascending', () => {
  const cmd = parseFilterCommand('montre-moi le moins cher');
  assert.ok(cmd);
  assert.equal(cmd.sort, 'price_asc');
  const out = applyProductFilters(SAMPLE, cmd);
  assert.equal(out[0].name, 'C');
});

check('sous 200€ filters by max price', () => {
  const cmd = parseFilterCommand('filtre selon le prix, moins de 200€');
  assert.ok(cmd);
  assert.equal(cmd.filters.maxPrice, 200);
  const out = applyProductFilters(SAMPLE, cmd);
  assert.deepEqual(
    out.map((p) => p.name).sort(),
    ['A', 'C']
  );
});

check('result_sample labels become products', () => {
  const products = productsFromResultSample([
    'Smartphone Samsung 279,90€',
    'iPhone 13',
  ]);
  assert.equal(products.length, 2);
  assert.equal(products[0].price, 279.9);
});

check('sortByPrice puts unknowns last', () => {
  const out = sortByPrice([
    { name: 'x', price: null },
    { name: 'y', price: 10 },
  ]);
  assert.equal(out[0].name, 'y');
});

check('marque follow-up is NOT stolen as local price_asc (Boulanger page filter)', () => {
  assert.strictEqual(
    parseFilterCommand('filtrer aussi selon marque beko'),
    null,
    'must return null so the browser agent opens Filtrer'
  );
  assert.strictEqual(parseFilterCommand('filtre par marque Dyson'), null);
  assert.strictEqual(parseFilterCommand('marque Samsung'), null);
});

check('vague filtr without marque still defaults to price sort', () => {
  const cmd = parseFilterCommand('filtre les resultats');
  assert.ok(cmd);
  assert.equal(cmd.sort, 'price_asc');
});

console.log(`\n${checks} checks passed`);
