/**
 * Run: node services/__manual__/siteSwitchIntent.check.js
 */

const assert = require('assert');
const {
  detectSiteSwitchIntent,
  hostnameOf,
} = require('../calculations/siteSwitchIntent');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('hostname strips www', () => {
  assert.strictEqual(hostnameOf('https://www.med.tn/foo'), 'med.tn');
});

check('va sur other site', () => {
  const r = detectSiteSwitchIntent('Va sur boulanger.com chercher un aspirateur', {
    currentSite: 'med.tn',
  });
  assert.strictEqual(r.switch, true);
  assert.strictEqual(r.targetHost, 'boulanger.com');
});

check('same site with nav verb is not a switch', () => {
  const r = detectSiteSwitchIntent('va sur med.tn', { currentSite: 'med.tn' });
  assert.strictEqual(r.switch, false);
});

check('moins cher is not a site switch', () => {
  const r = detectSiteSwitchIntent('donne moi les moins chers', {
    currentSite: 'boulanger.com',
  });
  assert.strictEqual(r.switch, false);
});

check('filtre Tunis is not a site switch', () => {
  const r = detectSiteSwitchIntent('filtre à Tunis', { currentSite: 'med.tn' });
  assert.strictEqual(r.switch, false);
});

check('bare domain differing from current', () => {
  const r = detectSiteSwitchIntent('boulanger.com', { currentUrl: 'https://med.tn/' });
  assert.strictEqual(r.switch, true);
});

// --- point 8: a brand name said out loud, no TLD ----------------------------

check('va sur Amazon (no TLD) is a switch', () => {
  const r = detectSiteSwitchIntent('va sur Amazon', { currentSite: 'fnac.com' });
  assert.strictEqual(r.switch, true);
  assert.strictEqual(r.targetHost, 'amazon.fr');
});

check('regarde plutot sur Fnac is a switch (sur + brand, no full nav verb)', () => {
  const r = detectSiteSwitchIntent('regarde plutôt sur Fnac', { currentSite: 'amazon.fr' });
  assert.strictEqual(r.switch, true);
  assert.strictEqual(r.targetHost, 'fnac.com');
});

check('cherche ca sur Cdiscount is a switch', () => {
  const r = detectSiteSwitchIntent('cherche ça sur Cdiscount', { currentSite: 'fnac.com' });
  assert.strictEqual(r.switch, true);
  assert.strictEqual(r.targetHost, 'cdiscount.com');
});

check('a bare brand name alone is a switch', () => {
  const r = detectSiteSwitchIntent('Fnac', { currentSite: 'amazon.fr' });
  assert.strictEqual(r.switch, true);
  assert.strictEqual(r.targetHost, 'fnac.com');
});

check('the two-word brand Leroy Merlin resolves', () => {
  const r = detectSiteSwitchIntent('va sur Leroy Merlin', { currentSite: 'fnac.com' });
  assert.strictEqual(r.switch, true);
  assert.strictEqual(r.targetHost, 'leroymerlin.fr');
});

check('a brand alias already matching the current site is not a switch', () => {
  const r = detectSiteSwitchIntent('cherche sur Amazon', { currentSite: 'amazon.fr' });
  assert.strictEqual(r.switch, false);
});

check('sur without a known brand is still not a switch', () => {
  // The same preposition that legitimizes "sur Amazon" must not fire on its own.
  const r = detectSiteSwitchIntent('filtre sur le prix', { currentSite: 'fnac.com' });
  assert.strictEqual(r.switch, false);
});

check('an unrelated mention deep in a long sentence with no verb or preposition is not a switch', () => {
  const r = detectSiteSwitchIntent(
    'je cherchais un pc gamer hier et amazon avait de bons prix parait-il',
    { currentSite: 'fnac.com' }
  );
  assert.strictEqual(r.switch, false);
});

console.log(`\n${checks} checks passed`);
