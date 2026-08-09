/**
 * NAVI — tapping a card must light the card.
 *
 * On the Fnac store list, one entry is a heading, an opening time and three
 * address lines. Focus mode treated each of those as its own unit, so tapping a
 * shop lit one line and left the other four at 35% opacity — the reader saw a
 * mostly-dark card and no way to fix it.
 *
 * The other half matters just as much: on an article the nearest container IS
 * the article, so a naive "always climb to the container" would light the whole
 * page and the feature would quietly stop working.
 *
 * Run: node services/__manual__/focusTargets.check.js
 */

const assert = require('assert');
const {
  looksLikeCard,
  shapeOf,
  focusGranularity,
  focusContainerFor,
  LIST_THRESHOLD,
} = require('../calculations/focusTargets');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

/** Minimal element stand-in. `up` is the parent. */
function el(tagName, className = '', up = null) {
  return { tagName, className, up };
}
const parentOf = (n) => n.up;

console.log('focusTargets');

// --- what a card looks like --------------------------------------------------

check('an article or a list item is a card on its own', () => {
  assert.strictEqual(looksLikeCard(el('ARTICLE')), true);
  assert.strictEqual(looksLikeCard(el('LI')), true);
});

check('the usual card class names are recognised', () => {
  for (const name of ['StoreCard_root__x1', 'product-tile', 'search-result', 'list-item']) {
    assert.strictEqual(looksLikeCard(el('DIV', name)), true, name);
  }
});

check('a bare wrapper is not a card', () => {
  for (const name of ['', 'wrapper', 'container', 'content']) {
    assert.strictEqual(looksLikeCard(el('DIV', name)), false, name);
  }
});

// --- list or prose -----------------------------------------------------------

check('THE STORE LIST: repeated same-shaped cards mean card focus', () => {
  const containers = [];
  for (let i = 0; i < 6; i += 1) containers.push(el('DIV', 'StoreCard_root__a1b'));
  assert.strictEqual(focusGranularity(containers), 'card');
});

check('AN ARTICLE: paragraphs in one container mean block focus', () => {
  // Every paragraph of an article shares one parent — the article. Climbing
  // there would light the entire page.
  const article = el('ARTICLE', 'post-body');
  assert.strictEqual(focusGranularity([article, article, article, article]), 'card');
  // …but distinct prose containers are not a list:
  const prose = [el('DIV', 'text'), el('DIV', 'text'), el('DIV', 'text')];
  assert.strictEqual(focusGranularity(prose), 'block');
});

check('two of a kind is a coincidence, not a list', () => {
  const pair = [el('DIV', 'promo-card'), el('DIV', 'promo-card')];
  assert.strictEqual(focusGranularity(pair), 'block');
  assert.strictEqual(LIST_THRESHOLD, 3);
});

check('cards of different shapes do not add up to a list', () => {
  const mixed = [
    el('DIV', 'promo-card'),
    el('DIV', 'product-tile'),
    el('DIV', 'news-item'),
  ];
  assert.strictEqual(focusGranularity(mixed), 'block');
});

check('shapeOf separates two kinds of card and joins two of a kind', () => {
  assert.strictEqual(shapeOf(el('DIV', 'StoreCard_a')), shapeOf(el('DIV', 'StoreCard_a extra')));
  assert.notStrictEqual(shapeOf(el('DIV', 'StoreCard_a')), shapeOf(el('DIV', 'Promo_b')));
});

check('junk never throws and never claims a list', () => {
  for (const bad of [null, undefined, 'nope', 42, {}]) {
    assert.strictEqual(focusGranularity(bad), 'block', String(bad));
  }
});

// --- climbing to the unit ----------------------------------------------------

check('THE FIX: a tapped address line resolves to its whole store card', () => {
  // Note both StoreCard_root AND StoreCard_body match "card" — taking the
  // nearest match would light half a card.
  const card = el('DIV', 'StoreCard_root__a1b');
  const body = el('DIV', 'StoreCard_body', card);
  const line = el('SPAN', 'address-line', body);

  assert.strictEqual(focusContainerFor(line, { parentOf }), card);
});

check('THE OTHER TRAP: it stops at the card, not the list holding the cards', () => {
  // `results-list` contains "result", so it looks like a card too. What tells
  // them apart is that the card repeats among its siblings and the list does not.
  const list = el('DIV', 'results-list', null);
  const cards = [
    el('DIV', 'StoreCard_root__a1b', list),
    el('DIV', 'StoreCard_root__a1b', list),
    el('DIV', 'StoreCard_root__a1b', list),
  ];
  const line = el('SPAN', 'address-line', cards[1]);
  const siblingsOf = (n) => (n.up === list ? cards : [n]);

  assert.strictEqual(focusContainerFor(line, { parentOf, siblingsOf }), cards[1]);
});

check('focus never climbs out of the reading column', () => {
  // Otherwise the whole page lights and the feature looks broken rather than off.
  const main = el('MAIN', 'reading', null);
  const card = el('DIV', 'card', main);
  const p = el('P', '', card);

  const isRoot = (n) => n === main;
  assert.strictEqual(focusContainerFor(p, { parentOf, isRoot }), card);

  // A paragraph directly under the root has no card to climb to.
  const loose = el('P', '', main);
  assert.strictEqual(focusContainerFor(loose, { parentOf, isRoot }), loose);
});

check('a landmark tag stops the climb even without isRoot', () => {
  const section = el('SECTION', 'wrap', null);
  const p = el('P', '', section);
  assert.strictEqual(focusContainerFor(p, { parentOf }), p);
});

check('a tapped list item is its own unit', () => {
  const li = el('LI', 'result', el('UL', '', null));
  assert.strictEqual(focusContainerFor(li, { parentOf }), li);
});

check('a stray paragraph on a list page still lights alone', () => {
  const main = el('MAIN', '', null);
  const p = el('P', 'intro', main);
  assert.strictEqual(focusContainerFor(p, { parentOf, isRoot: (n) => n === main }), p);
});

check('a cycle cannot hang the climb', () => {
  // This runs on every tap; one infinite walk freezes the page under the finger.
  const node = el('SPAN', 'x');
  node.up = node;
  assert.strictEqual(focusContainerFor(node, { parentOf }), node);
});

check('a missing parentOf degrades to the element itself', () => {
  const node = el('SPAN', 'x');
  assert.strictEqual(focusContainerFor(node, {}), node);
  assert.strictEqual(focusContainerFor(null, { parentOf }), null);
});

console.log(`\n${checks} checks passed`);
