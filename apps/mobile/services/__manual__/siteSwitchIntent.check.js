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

console.log(`\n${checks} checks passed`);
