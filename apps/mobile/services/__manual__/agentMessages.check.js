/**
 * NAVI — no internal diagnostic ever reaches the user.
 *
 * THE SCREENSHOT THIS IS WRITTEN AGAINST. A French user, on a French UI, read:
 *
 *     Navi n'a pas pu planifier l'étape suivante :
 *     Page snapshot exceeds 400 interactive elements.
 *
 * That is a FastAPI `detail` string, in English, about an internal element cap,
 * spoken aloud by a French TTS voice. It got there through one substitution —
 * `${error.message}` in the fallback branch of `planFailureMessage`.
 *
 * These functions are the last line between a server error and a person, which
 * is exactly why they need asserting. Until this file they could not be: they
 * lived in `NaviBrowserAgent`, which imports through `@/` and cannot be loaded
 * by the bare-node check runner. The module even carried an
 * `export { planFailureMessage }` labelled "exported for checks", against a
 * check nobody could write.
 *
 * Run: node services/__manual__/agentMessages.check.js
 */

const assert = require('assert');
const {
  actionStatusMessage,
  planFailureMessage,
  unreadPageMessage,
  stallAskMessage,
} = require('../calculations/agentMessages');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

/** Words that betray an untranslated server or SDK string. */
const ENGLISH_TELLS = [
  'snapshot',
  'exceeds',
  'interactive elements',
  'Internal Server Error',
  'Bad Gateway',
  'rate limit',
  'Traceback',
  'undefined',
  'null',
  'Error:',
];

function assertFrenchAndClean(text, context) {
  assert.ok(text && text.length > 10, `${context}: empty or stub message`);
  for (const tell of ENGLISH_TELLS) {
    assert.ok(
      !text.toLowerCase().includes(tell.toLowerCase()),
      `${context}: leaked "${tell}" -> ${text}`
    );
  }
}

// --- the regression --------------------------------------------------------

check('the 413 that reached the user is now French and actionable', () => {
  // THE exact failure. The server said "Page snapshot exceeds 400 interactive
  // elements"; the user must never see any of it.
  const text = planFailureMessage({
    status: 413,
    message: 'Page snapshot exceeds 400 interactive elements',
  });
  assertFrenchAndClean(text, '413');
  assert.ok(/dense/i.test(text), text);
});

check('the fallback is a fixed sentence, not the error message', () => {
  // The one substitution that caused this. An error with no status and no
  // retryable flag hits the last branch — which must not echo it.
  const text = planFailureMessage({
    message: 'ValueError: something internal exploded at line 42',
  });
  assertFrenchAndClean(text, 'fallback');
  assert.ok(!text.includes('ValueError'), text);
  assert.ok(!text.includes('line 42'), text);
});

check('no status carries any server text through', () => {
  for (const message of [
    'Page snapshot exceeds 400 interactive elements',
    'Internal Server Error',
    "SDKError: API error occurred: Status 429. Body: {'message':'Rate limit exceeded'}",
    '<html><body>502 Bad Gateway</body></html>',
  ]) {
    for (const status of [null, 400, 403, 413, 422, 500, 502, 503]) {
      assertFrenchAndClean(planFailureMessage({ status, message }), `status=${status}`);
    }
  }
});

// --- each branch says something the user can act on ------------------------

check('a timeout says the page is still there', () => {
  const text = planFailureMessage({ message: 'Timeout' });
  assertFrenchAndClean(text, 'timeout');
  assert.ok(/toujours là/i.test(text), text);
});

check('a 5xx blames the server, not the user', () => {
  const text = planFailureMessage({ status: 503, message: 'Service Unavailable' });
  assertFrenchAndClean(text, '503');
  assert.ok(/serveur/i.test(text), text);
});

check('a dropped connection is distinguishable from a server fault', () => {
  const offline = planFailureMessage({ retryable: true, message: 'Network request failed' });
  const server = planFailureMessage({ status: 500, message: 'boom' });
  assertFrenchAndClean(offline, 'offline');
  assert.notStrictEqual(offline, server, 'these are different problems for the user');
  assert.ok(/réseau/i.test(offline), offline);
});

check('a missing or malformed error still produces usable copy', () => {
  for (const bad of [null, undefined, {}, 'a string', 42]) {
    assertFrenchAndClean(planFailureMessage(bad), JSON.stringify(bad));
  }
});

// --- the page-read failures ------------------------------------------------

check('a 503 blames the site, not Navi', () => {
  // « le script n'a pas répondu » was shown for a page that returned 503 —
  // technically true, and it points the user at Navi when the site is down.
  const text = unreadPageMessage(null, { status: 503 });
  assertFrenchAndClean(text, '503 page');
  assert.ok(/503/.test(text), text);
  assert.ok(/n.est pas vous/i.test(text), text);
  assert.ok(!/script/i.test(text), `must not blame the script: ${text}`);
});

check('a 404 offers to go back', () => {
  const text = unreadPageMessage(null, { status: 404 });
  assertFrenchAndClean(text, '404');
  assert.ok(/n.existe pas/i.test(text), text);
});

check('a 403 names the automated-access block', () => {
  const text = unreadPageMessage(null, { status: 403, botBlocked: true });
  assertFrenchAndClean(text, '403');
  assert.ok(/403/.test(text), text);
  assert.ok(/automatis/i.test(text), text);
});

check('silence with no HTTP failure still says what happened', () => {
  const text = unreadPageMessage(null, null);
  assertFrenchAndClean(text, 'silence');
  assert.ok(/script/i.test(text), 'the script explanation is right when nothing failed');
});

check('a page that answered with its own error reads differently from silence', () => {
  const silent = unreadPageMessage(null, null);
  const errored = unreadPageMessage({ error: 'DOM walk failed' }, null);
  assertFrenchAndClean(errored, 'snapshot error');
  assert.notStrictEqual(silent, errored);
  assert.ok(!errored.includes('DOM walk failed'), 'the internal error must not leak');
});

check('every unreadPageMessage branch is French and clean', () => {
  const cases = [
    [null, null],
    [null, { status: 500 }],
    [null, { status: 404 }],
    [null, { status: 403 }],
    [null, { status: null, description: '' }],
    [{ error: 'x' }, null],
    [{}, null],
  ];
  for (const [snapshot, navError] of cases) {
    assertFrenchAndClean(unreadPageMessage(snapshot, navError), JSON.stringify(navError));
  }
});

check('ref inconnu never reaches the user', () => {
  const text = actionStatusMessage("ref inconnu: 'query' — nouvel essai après rechargement de la page");
  assert.ok(!/ref inconnu/i.test(text), text);
  assert.ok(/trouve pas|réessaie|reessaie/i.test(text), text);
  assertFrenchAndClean(text, 'ref inconnu');
});

check('friendly wait why passes through', () => {
  const why = 'Je ne trouve pas le champ sur cette page — nouvel essai';
  assert.equal(actionStatusMessage(why), why);
});

check('covered stall never invents Remplissez Chercher', () => {
  const text = stallAskMessage({
    reason: 'covered',
    fieldLabel: 'Chercher',
    lastActionType: 'click',
  });
  assert.ok(/masque|bandeau|cookies/i.test(text), text);
  assert.ok(!/Remplissez/i.test(text), text);
});

check('type stall may still name the field', () => {
  const text = stallAskMessage({
    reason: 'repeat',
    fieldLabel: 'Chercher',
    lastActionType: 'type',
  });
  assert.ok(/Remplissez.*Chercher/i.test(text), text);
});

console.log(`\n${checks} checks passed`);
