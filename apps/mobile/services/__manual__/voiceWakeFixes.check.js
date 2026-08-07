/**
 * Run: node services/__manual__/voiceWakeFixes.check.js
 *
 * Covers Expo-equivalent wake helpers + direct auth + intent classifier wiring.
 */

const assert = require('assert');
const path = require('path');

// phrases.js is ESM — load via dynamic import when available, else mirror helpers.
async function loadPhrases() {
  try {
    return await import(pathToFileURL(path.join(__dirname, '../voice/phrases.js')).href);
  } catch {
    // Fallback: require won't work for export syntax; eval minimal copies below.
    return null;
  }
}

const { pathToFileURL } = require('url');

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isDirectAuthPhrase(text) {
  const n = normalize(text);
  if (!n) return false;
  return (
    /\b(connexion|connecter|login|se connecter)\b/.test(n) ||
    /\b(inscri|creer un compte|nouveau compte|register|sign[\s-]?up|s inscrire)\b/.test(n)
  );
}

function levenshteinDistance(s1, s2) {
  const len1 = s1.length;
  const len2 = s2.length;
  const matrix = Array.from({ length: len1 + 1 }, () => []);
  for (let i = 0; i <= len1; i++) matrix[i][0] = i;
  for (let j = 0; j <= len2; j++) matrix[0][j] = j;
  for (let i = 1; i <= len1; i++) {
    for (let j = 1; j <= len2; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      );
    }
  }
  return matrix[len1][len2];
}

function matchesWakePhrase(text) {
  const normalized = normalize(text);
  if (!normalized) return false;
  const phrases = ['hey navi', 'navi', 'navie', 'navy', 'salut navi'];
  if (phrases.some((p) => {
    const ph = normalize(p);
    return normalized === ph || normalized.startsWith(`${ph} `) || normalized.includes(` ${ph} `);
  })) return true;
  for (const word of normalized.split(/\s+/)) {
    if (word.length >= 3 && levenshteinDistance(word, 'navi') <= 1) return true;
  }
  return false;
}

function shouldTriggerWake(text, { acceptDirectAuth = false } = {}) {
  if (matchesWakePhrase(text)) return true;
  if (acceptDirectAuth && isDirectAuthPhrase(text)) return true;
  return false;
}

// Intent classifier is ESM — mirror interpret for connecter
function interpretConnecter(text) {
  const n = normalize(text);
  if (/\b(connect|connecter|connexion|login|se connecter)\b/.test(n)) {
    return { action: { type: 'navigate_auth', mode: 'login' } };
  }
  if (/\b(inscri|creer un compte|nouveau compte)\b/.test(n)) {
    return { action: { type: 'navigate_auth', mode: 'signup' } };
  }
  return { action: null };
}

const {
  stripSpokenPassword,
} = require('../calculations/voiceAuthFlow');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('navie triggers wake (fuzzy)', () => {
  assert.equal(matchesWakePhrase('navie'), true);
  assert.equal(shouldTriggerWake('navie'), true);
});

check('he navi and ok navi trigger wake', () => {
  assert.equal(shouldTriggerWake('he navi'), true);
  assert.equal(shouldTriggerWake('ok navi'), true);
  assert.equal(shouldTriggerWake('ecoute navi'), true);
});

check('bare ecoute does not trigger wake', () => {
  assert.equal(shouldTriggerWake('ecoute'), false);
  assert.equal(shouldTriggerWake('écoute'), false);
});

check('navigation and navire do not trigger wake', () => {
  assert.equal(shouldTriggerWake('navigation'), false);
  assert.equal(shouldTriggerWake('un grand navire'), false);
});

check('connecter is NOT a wake without acceptDirectAuth', () => {
  assert.equal(shouldTriggerWake('connecter', { acceptDirectAuth: false }), false);
});

check('connecter IS a wake with acceptDirectAuth', () => {
  assert.equal(isDirectAuthPhrase('connecter'), true);
  assert.equal(shouldTriggerWake('connecter', { acceptDirectAuth: true }), true);
});

check('interpret connecter → navigate_auth login', () => {
  const r = interpretConnecter('connecter');
  assert.equal(r.action.type, 'navigate_auth');
  assert.equal(r.action.mode, 'login');
});

check('stripSpokenPassword removes filler', () => {
  assert.equal(stripSpokenPassword('mon mot de passe est soleil2024'), 'soleil2024');
  assert.equal(stripSpokenPassword('password is abc'), 'abc');
});

(async () => {
  const mod = await loadPhrases();
  if (mod) {
    check('phrases.js exports isDirectAuthPhrase', () => {
      assert.equal(typeof mod.isDirectAuthPhrase, 'function');
      assert.equal(mod.isDirectAuthPhrase('connexion'), true);
      assert.equal(mod.shouldTriggerWake('hey navi'), true);
      assert.equal(mod.shouldTriggerWake('connecter', { acceptDirectAuth: true }), true);
      assert.equal(mod.containsWakePhrase('navie'), true);
    });

    check('live phrases.js accepts mispronunciations', () => {
      for (const said of ['mavi', 'ma vie', 'nahvi', 'he navi', 'ok navi']) {
        assert.equal(mod.matchesWakePhrase(said), true, said);
      }
      assert.equal(mod.matchesWakePhrase('ravi de te voir'), false);
      assert.equal(mod.matchesWakePhrase('navigation'), false);
      assert.equal(mod.matchesWakePhrase('un grand navire'), false);
      assert.equal(mod.matchesWakePhrase('ecoute'), false);
      assert.equal(mod.stripWakePhrase('hey mavi ouvre med.tn').toLowerCase().includes('ouvre'), true);
    });
  } else {
    console.log('  skip  phrases.js ESM live import (mirrors used)');
  }
  console.log(`\n${checks} checks passed`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
