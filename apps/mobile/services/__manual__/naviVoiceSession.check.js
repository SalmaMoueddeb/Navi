/**
 * Run: node services/__manual__/naviVoiceSession.check.js
 */

const assert = require('assert');

// CommonJS bridge — the module uses Expo `@/` imports, so mirror the pure helpers
// here for offline check (same logic as naviVoiceSession.js).
function classifyPreAuthIntent(text) {
  const n = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .trim();
  if (!n) return 'none';
  if (/\b(inscri|creer un compte|nouveau compte|register|sign up)\b/.test(n)) return 'register';
  if (/\b(connexion|connecter|login|se connecter|compte)\b/.test(n)) return 'auth';
  if (/\b(passer|skip|plus tard|ignorer)\b/.test(n)) return 'skip_games';
  if (
    /\b(cest parti|commencer|demarrer|go|oui|ouais|ok|daccord)\b/.test(n) ||
    /\bparti\b/.test(n)
  ) {
    return 'start';
  }
  return 'none';
}

function isNegative(raw) {
  const n = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  return /^(non|nan|no|nope|pas ca|incorrect|faux)(\s|$|[.!,])/.test(n);
}

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('welcome CTAs', () => {
  assert.strictEqual(classifyPreAuthIntent("c'est parti"), 'start');
  assert.strictEqual(classifyPreAuthIntent('connexion'), 'auth');
  assert.strictEqual(classifyPreAuthIntent('créer un compte'), 'register');
  assert.strictEqual(classifyPreAuthIntent('passer'), 'skip_games');
});

check('empty wake is none (host decides)', () => {
  assert.strictEqual(classifyPreAuthIntent(''), 'none');
});

check('unrecognised speech is not start', () => {
  assert.strictEqual(classifyPreAuthIntent('va sur boulanger.com'), 'none');
});

check('negative confirmations', () => {
  assert.strictEqual(isNegative('non'), true);
  assert.strictEqual(isNegative('oui'), false);
});

console.log(`\n${checks} checks passed`);
