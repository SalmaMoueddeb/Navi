/**
 * NAVI — dismissing the cookie wall, and only the cookie wall.
 *
 * WHY THE AGENT CLICKS THIS ITSELF. A consent dialog is a full-screen overlay.
 * Until it is gone, every real control reports `covered` to the click guard,
 * every planned action fails, and the loop reads the stillness as a stall —
 * « Navi n'avance plus », which is true and no help.
 *
 * THE ASYMMETRY THAT SHAPES THIS FILE. « Tout accepter » and « Refuser tout »
 * differ by one word, and confusing them is not a symmetric mistake: one
 * dismisses a dialog, the other changes what the user has agreed to or walks
 * into a settings flow the agent has no business in. So most of what follows is
 * about what must NOT be clicked.
 *
 * Run: node services/__manual__/consentBanner.check.js
 */

const assert = require('assert');
const { findConsentButton } = require('../calculations/consentBanner');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const el = (ref, label, extra = {}) => ({ ref, tag: 'button', label, ...extra });

// --- what it accepts -------------------------------------------------------

check('the common French accept wordings are found', () => {
  for (const label of [
    'Tout accepter',
    'Accepter tout',
    "J'accepter".replace("J'accepter", "J'accepte"),
    'Accepter',
    'Accepter les cookies',
    'Tout autoriser',
  ]) {
    const found = findConsentButton([el('1', label), el('2', 'Rechercher')]);
    assert.ok(found, `not found: ${label}`);
    assert.strictEqual(found.ref, '1', label);
  }
});

check('English wordings are found too', () => {
  // The users are French; the consent libraries are not.
  for (const label of ['Accept all', 'Allow all cookies', 'I accept', 'Got it']) {
    assert.ok(findConsentButton([el('1', label)]), label);
  }
});

check('accents and case do not matter', () => {
  assert.ok(findConsentButton([el('1', 'TOUT ACCEPTER')]));
  assert.ok(findConsentButton([el('1', "J'accepte")]));
});

check('a cookie-named element wins over a bare Accepter elsewhere', () => {
  // "Accepter" also appears on terms-of-sale and newsletter dialogs. An element
  // whose own text names cookies is the confident match.
  const found = findConsentButton([
    el('1', 'Accepter'),
    el('2', 'Tout accepter', { name: 'cookie-consent-accept' }),
  ]);
  assert.strictEqual(found.ref, '2');
});

// --- what it must never touch ----------------------------------------------

check('Refuser is never clicked', () => {
  // One word from "Accepter", and the wrong outcome is not recoverable by
  // clicking again.
  for (const label of ['Refuser', 'Refuser tout', 'Reject all', 'Decline']) {
    assert.strictEqual(findConsentButton([el('1', label)]), null, label);
  }
});

check('the settings flow is never entered', () => {
  // A wrong click in there changes the user's privacy settings rather than
  // dismissing a dialog, and the agent cannot navigate back out.
  for (const label of [
    'Paramétrer',
    'Personnaliser mes choix',
    'Gérer mes préférences',
    'Manage options',
    'Plus d’options',
  ]) {
    assert.strictEqual(findConsentButton([el('1', label)]), null, label);
  }
});

check('a policy link is never clicked', () => {
  for (const label of ['En savoir plus', 'Politique de confidentialité', 'Privacy policy']) {
    assert.strictEqual(findConsentButton([el('1', label, { tag: 'a' })]), null, label);
  }
});

check('a mixed banner picks accept and leaves the rest', () => {
  // The real shape of a consent dialog.
  const found = findConsentButton([
    el('1', 'Politique de confidentialité', { tag: 'a' }),
    el('2', 'Paramétrer'),
    el('3', 'Refuser tout'),
    el('4', 'Tout accepter'),
  ]);
  assert.strictEqual(found.ref, '4');
});

check('a disabled accept button is skipped', () => {
  assert.strictEqual(findConsentButton([el('1', 'Tout accepter', { disabled: true })]), null);
});

check('a long sentence is not a consent button', () => {
  // Prose containing the word "accepter" is not a control.
  const long = 'En continuant vous acceptez notre politique de cookies et nos conditions';
  assert.strictEqual(findConsentButton([el('1', long)]), null);
});

// --- ordinary pages must be untouched --------------------------------------

check('a page with no banner yields nothing', () => {
  const page = [el('1', 'Rechercher'), el('2', 'Connexion'), el('3', 'Panier')];
  assert.strictEqual(findConsentButton(page), null);
});

check('garbage input is safe', () => {
  for (const bad of [null, undefined, [], 'nope', [{}, { ref: null }]]) {
    assert.strictEqual(findConsentButton(bad), null, JSON.stringify(bad));
  }
});

console.log(`\n${checks} checks passed`);
