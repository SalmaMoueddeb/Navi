/**
 * Run: node services/__manual__/readResultsCommand.check.js
 */

const assert = require('assert');
const {
  parseReadResultsCommand,
  describeReadResult,
  ordinalLabel,
  formatPrice,
} = require('../calculations/readResultsCommand');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

// --- parsing -----------------------------------------------------------

check('lis-moi le nom du premier produit', () => {
  const cmd = parseReadResultsCommand('lis-moi le nom du premier produit');
  assert.deepStrictEqual(cmd, { index: 0, field: 'name' });
});

check('quel est le prix du deuxième', () => {
  const cmd = parseReadResultsCommand('quel est le prix du deuxième');
  assert.deepStrictEqual(cmd, { index: 1, field: 'price' });
});

check('comment s\'appelle le troisième', () => {
  const cmd = parseReadResultsCommand("comment s'appelle le troisième");
  assert.deepStrictEqual(cmd, { index: 2, field: 'name' });
});

check('dis-moi la note du premier', () => {
  const cmd = parseReadResultsCommand('dis-moi la note du premier');
  assert.deepStrictEqual(cmd, { index: 0, field: 'rating' });
});

check('short ordinal forms (1er, 2e, 3eme)', () => {
  assert.deepStrictEqual(parseReadResultsCommand('lis le 1er'), { index: 0, field: 'name' });
  assert.deepStrictEqual(parseReadResultsCommand('lis le 2e'), { index: 1, field: 'name' });
  assert.deepStrictEqual(parseReadResultsCommand('lis le 3eme'), { index: 2, field: 'name' });
});

check('no ordinal at all is not a read command', () => {
  assert.strictEqual(parseReadResultsCommand('quel est le prix'), null);
  assert.strictEqual(parseReadResultsCommand('le prix a augmenté'), null);
});

check('an ordinal with no trigger word is left to the browser agent (a selection, not a read)', () => {
  assert.strictEqual(parseReadResultsCommand('clique sur le premier'), null);
  assert.strictEqual(parseReadResultsCommand('ouvre le deuxième'), null);
});

check('empty and garbage input never throws', () => {
  for (const bad of ['', null, undefined, '   ', 42, {}]) {
    assert.strictEqual(parseReadResultsCommand(bad), null, JSON.stringify(bad));
  }
});

check('field defaults to name when none is named', () => {
  const cmd = parseReadResultsCommand('lis-moi le premier');
  assert.deepStrictEqual(cmd, { index: 0, field: 'name' });
});

// --- describing the answer ----------------------------------------------

const RESULTS = [
  { name: 'Asus Vivobook 15', price: 899, rating: 4.2 },
  { name: 'Lenovo IdeaPad', price: 749.9, rating: 3.8 },
];

check('the name is read for the requested ordinal', () => {
  const reply = describeReadResult({ index: 0, field: 'name' }, RESULTS);
  assert.ok(reply.includes('Asus Vivobook 15'), reply);
});

check('the price is formatted, not raw', () => {
  const reply = describeReadResult({ index: 1, field: 'price' }, RESULTS);
  assert.ok(reply.includes('749,9') || reply.includes('749.9'), reply);
  assert.ok(reply.includes('€'), reply);
});

check('the rating is read to one decimal out of 5', () => {
  const reply = describeReadResult({ index: 0, field: 'rating' }, RESULTS);
  assert.ok(reply.includes('4.2/5'), reply);
});

check('asking beyond the list length says how many there are', () => {
  const reply = describeReadResult({ index: 5, field: 'name' }, RESULTS);
  assert.ok(reply.includes('2'), reply);
});

check('an empty results list gets its own message', () => {
  const reply = describeReadResult({ index: 0, field: 'name' }, []);
  assert.ok(/pas de r.sultats/.test(reply), reply);
});

check('a missing field on an existing item is reported, not undefined', () => {
  const reply = describeReadResult({ index: 0, field: 'rating' }, [{ name: 'X', price: 10 }]);
  assert.ok(!/undefined/.test(reply), reply);
});

// --- helpers --------------------------------------------------------------

check('ordinalLabel matches French ordinals up to 5, then falls back', () => {
  assert.strictEqual(ordinalLabel(0), 'premier');
  assert.strictEqual(ordinalLabel(2), 'troisième');
  assert.strictEqual(ordinalLabel(9), '10e');
});

check('formatPrice mirrors SearchResultsCard.formatPrice', () => {
  assert.strictEqual(formatPrice(null), null);
  assert.strictEqual(formatPrice(''), null);
  assert.strictEqual(formatPrice('not a number'), 'not a number');
  assert.ok(formatPrice(900).includes('900'));
});

console.log(`\n${checks} checks passed`);
