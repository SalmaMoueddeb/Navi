/**
 * NAVI — the chat must report the page's results, not its furniture.
 *
 * THE SCREENSHOT THIS IS WRITTEN AGAINST. « Ouvre Wikipedia et cherche
 * "Rome wars" » ran correctly and the conversation said:
 *
 *     J'ai trouvé « Wikipedia:Verifiability » et « Wikipedia:No original
 *     research ».
 *
 * Both are editorial policy pages, linked from the notice banner MediaWiki puts
 * at the top of every search result page. Ancient Rome, Roman Kingdom and Roman
 * Republic were right there underneath and went unmentioned.
 *
 * The old rule — "the first 8 links of 12+ characters that are in the viewport"
 * — is three proxies for "interesting" and no reference to the question, so any
 * site with wordy chrome outranks its own content.
 *
 * Run: node services/__manual__/resultSampling.check.js
 */

const assert = require('assert');
const { rankResults, sampleLabels, isChrome } = require('../calculations/resultSampling');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const link = (label, href = '/wiki/x') => ({ tag: 'a', label, href, inViewport: true });

// The page from the screenshot, in the order MediaWiki renders it.
const WIKIPEDIA_SEARCH = [
  link('Wikipedia:Verifiability', '/wiki/Wikipedia:Verifiability'),
  link('Wikipedia:No original research', '/wiki/Wikipedia:No_original_research'),
  link('Ancient Rome', '/wiki/Ancient_Rome'),
  link('Roman Kingdom', '/wiki/Roman_Kingdom'),
  link('Roman Republic', '/wiki/Roman_Republic'),
  link('Help:Searching', '/wiki/Help:Searching'),
  link('Privacy policy', '/wiki/Privacy_policy'),
  link('Create account', '/w/index.php?returnto=X'),
];

check('THE SCREENSHOT: policy pages never outrank the answers', () => {
  const titles = sampleLabels(WIKIPEDIA_SEARCH, { query: 'Rome wars' });

  assert.ok(!titles.includes('Wikipedia:Verifiability'), 'namespace page reported as a finding');
  assert.ok(!titles.includes('Wikipedia:No original research'));
  assert.ok(!titles.includes('Help:Searching'));
  // And the real answers are there, most relevant first.
  assert.strictEqual(titles[0], 'Ancient Rome', 'the one that mentions Rome leads');
  assert.ok(titles.includes('Roman Kingdom'));
  assert.ok(titles.includes('Roman Republic'));
});

check('site furniture is rejected in both languages', () => {
  for (const label of [
    'Privacy policy',
    'Create account',
    'Mentions légales',
    "Conditions d'utilisation",
    'Politique de confidentialité',
    'Se connecter',
    'Mon compte',
    'Nous contacter',
    'Faire un don',
  ]) {
    assert.strictEqual(isChrome(label, '/x'), true, label);
  }
});

check('gestures are not findings', () => {
  // Real links, but they name an action rather than a thing, so they can never
  // be read back as "j'ai trouvé …".
  for (const label of ['En savoir plus', 'Voir tout', 'Read more', 'Show more']) {
    assert.strictEqual(isChrome(label, '/x'), true, label);
  }
});

check('links that go nowhere are rejected', () => {
  assert.strictEqual(isChrome('Retour en haut', '#top'), true);
  assert.strictEqual(isChrome('Nous écrire', 'mailto:a@b.c'), true);
  assert.strictEqual(isChrome('Modifier cette page', '/w/index.php?action=edit'), true);
});

check('a real product list survives untouched', () => {
  // boulanger.com after a search for "aspirateur balai" — nothing here should
  // be filtered, and the ones naming the product should lead.
  const page = [
    link('Livraison et retrait', '/livraison'),
    link('Aspirateur balai Dyson V15 Detect', '/ref/dyson-v15'),
    link('Bosch Unlimited 7 aspirateur balai', '/ref/bosch-u7'),
    link('Cafetière Nespresso Vertuo', '/ref/nespresso'),
  ];
  const titles = sampleLabels(page, { query: 'aspirateur balai' });

  assert.ok(titles[0].includes('Dyson') || titles[0].includes('Bosch'));
  assert.ok(titles.some((t) => t.includes('Nespresso')), 'unrelated items still listed, just lower');
});

check('with no query, page order is preserved', () => {
  // A product grid or a list of dates may never repeat the search term. The
  // sampler still has to describe what is on screen.
  const titles = sampleLabels(WIKIPEDIA_SEARCH, { query: '' });
  assert.strictEqual(titles[0], 'Ancient Rome', 'first non-chrome link, in page order');
  assert.ok(titles.length >= 3);
});

check('duplicates collapse', () => {
  const page = [link('Ancient Rome'), link('Ancient Rome'), link('Roman Republic')];
  assert.deepStrictEqual(sampleLabels(page, { query: 'rome' }), [
    'Ancient Rome',
    'Roman Republic',
  ]);
});

check('rankResults keeps the href so a result can be opened', () => {
  const [first] = rankResults(WIKIPEDIA_SEARCH, { query: 'Rome wars' });
  assert.strictEqual(first.title, 'Ancient Rome');
  assert.strictEqual(first.href, '/wiki/Ancient_Rome');
});

check('the limit is honoured', () => {
  assert.ok(sampleLabels(WIKIPEDIA_SEARCH, { query: 'rome', limit: 2 }).length <= 2);
});

check('non-links are ignored', () => {
  const page = [
    { tag: 'button', label: 'Ancient Rome', inViewport: true },
    { tag: 'input', label: 'Rome', inViewport: true },
    link('Roman Republic'),
  ];
  assert.deepStrictEqual(sampleLabels(page, { query: 'rome' }), ['Roman Republic']);
});

check('garbage never throws', () => {
  for (const bad of [null, undefined, 'nope', 42, [null], [{}], [{ tag: 'a' }]]) {
    assert.deepStrictEqual(sampleLabels(bad, { query: 'x' }), []);
  }
});

console.log(`\n${checks} checks passed.`);
