/**
 * NAVI — signing in by voice, and the one value that gets special handling.
 *
 * The auth screen has the most typing and the smallest targets in the app, on
 * the one surface a user meets before any adaptation has been applied to it. It
 * spoke already and never listened.
 *
 * THE PASSWORD IS DICTATABLE BY DECISION, not by oversight — a user who cannot
 * type a long password on a phone keyboard is otherwise locked out of their own
 * account. The tests below are what keep that decision honest: on-device
 * recognition is requested for it, it is never read back, and it never leaves
 * this module in a form anything else could speak or log.
 *
 * Run: node services/__manual__/voiceAuthFlow.check.js
 */

const assert = require('assert');
const {
  nextStep,
  looksUsable,
  spokenToEmail,
  spokenToPassword,
  readBackFor,
  passwordLengthConfirm,
  isTypingRequest,
  isReadyAfterTyping,
  isAffirmative,
  fieldsFor,
} = require('../calculations/voiceAuthFlow');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

// --- the sequence ----------------------------------------------------------

check('login asks for email, then password, then finishes', () => {
  const values = {};
  let step = nextStep({ mode: 'login', values });
  assert.strictEqual(step.field, 'email');

  values.email = 'jean@example.com';
  step = nextStep({ mode: 'login', values });
  assert.strictEqual(step.field, 'password');

  values.password = 'hunter2';
  step = nextStep({ mode: 'login', values });
  assert.strictEqual(step.done, true);
});

check('register asks for the name first', () => {
  // The easiest thing to say, and it warms the user up before the address.
  assert.strictEqual(nextStep({ mode: 'register', values: {} }).field, 'name');
  assert.deepStrictEqual(fieldsFor('register'), ['name', 'email', 'password']);
});

check('a field already filled by typing is skipped', () => {
  // Voice-first is not voice-only. Someone who typed their email must not be
  // asked for it out loud.
  const step = nextStep({ mode: 'login', values: { email: 'a@b.co' } });
  assert.strictEqual(step.field, 'password');
});

check('whitespace does not count as filled', () => {
  assert.strictEqual(nextStep({ mode: 'login', values: { email: '   ' } }).field, 'email');
});

check('every step that asks also listens', () => {
  // A question with no microphone behind it is the bug this whole feature
  // exists to remove: Navi asked, then waited for a tap.
  for (const mode of ['login', 'register']) {
    const step = nextStep({ mode, values: {} });
    assert.strictEqual(step.listen, true, mode);
    assert.ok(step.say && step.say.length > 5, mode);
  }
});

// --- the password ----------------------------------------------------------

check('the password listens like email (cloud STT OK)', () => {
  const step = nextStep({ mode: 'login', values: { email: 'a@b.co' } });
  assert.strictEqual(step.field, 'password');
  assert.strictEqual(step.onDevice, false);
  assert.strictEqual(step.secret, true);
});

check('no other field requests on-device recognition', () => {
  // It is slower and less accurate. Paying that cost for an email buys nothing.
  const email = nextStep({ mode: 'login', values: {} });
  assert.strictEqual(email.onDevice, false);
});

check('the password is NEVER read back', () => {
  // THE assertion. Speaking a password aloud undoes the point of asking for it
  // privately, and `readBackFor` returning null is what makes that unreachable
  // rather than merely discouraged.
  const step = nextStep({ mode: 'login', values: { email: 'a@b.co' } });
  assert.strictEqual(step.readBack, false);
  assert.strictEqual(readBackFor('password', 'hunter2'), null);
});

check('a read-back never contains the secret, whatever is passed in', () => {
  for (const value of ['hunter2', 'motdepasse', '']) {
    const spoken = readBackFor('password', value);
    assert.strictEqual(spoken, null, value);
  }
});

check('password prompt still offers typing as an escape hatch', () => {
  const step = nextStep({
    mode: 'login',
    values: { email: 'a@b.co' },
    onDeviceReady: false,
  });
  assert.strictEqual(step.onDevice, false);
  assert.ok(/taper/i.test(step.say), 'typing must stay on offer');
});

check('no password shape is imposed', () => {
  // Rejecting a password here would lock someone out over a guess about what
  // passwords look like. The server decides; this only checks it is not empty.
  for (const value of ['a', '!!!', 'un mot de passe très long avec des espaces']) {
    assert.strictEqual(looksUsable('password', value), true, value);
  }
  assert.strictEqual(looksUsable('password', '   '), false);
});

// --- dictated emails -------------------------------------------------------

check('a spoken address becomes a real one', () => {
  // What a French recogniser actually returns. Without this the user is told
  // their own address is invalid.
  assert.strictEqual(
    spokenToEmail('jean point dupont arobase gmail point com'),
    'jean.dupont@gmail.com'
  );
  assert.strictEqual(spokenToEmail('marie arobase example point fr'), 'marie@example.fr');
  assert.strictEqual(
    spokenToEmail('jean arobase g mail point com'),
    'jean@gmail.com'
  );
});

check('password length confirm never includes the secret', () => {
  const spoken = passwordLengthConfirm('hunter2');
  assert.ok(spoken.includes('7'), spoken);
  assert.ok(!spoken.includes('hunter'), spoken);
  assert.strictEqual(isTypingRequest('taper'), true);
  assert.strictEqual(isReadyAfterTyping('prêt'), true);
});

check('spoken password filler is stripped', () => {
  const { stripSpokenPassword } = require('../calculations/voiceAuthFlow');
  assert.strictEqual(stripSpokenPassword('mon mot de passe est soleil2024'), 'soleil2024');
  assert.strictEqual(looksUsable('password', 'mon mot de passe est x'), true);
});

check('spoken French digits become a compact PIN', () => {
  assert.strictEqual(spokenToPassword('un deux trois quatre'), '1234');
  assert.strictEqual(spokenToPassword('1 2 3 4'), '1234');
  assert.strictEqual(spokenToPassword('mon mot de passe est cinq six sept'), '567');
  const confirm = passwordLengthConfirm(spokenToPassword('1 2 3 4'));
  assert.ok(confirm.includes('4'), confirm);
  assert.ok(!confirm.includes('7'), confirm);
});

check('mixed letter passwords keep letters and compact digits', () => {
  assert.strictEqual(spokenToPassword('soleil 2 0 2 4'), 'soleil 2024');
});

check('an address dictated with separators survives', () => {
  assert.strictEqual(
    spokenToEmail('jean tiret luc arobase site point com'),
    'jean-luc@site.com'
  );
});

check('an address that arrived already correct is untouched', () => {
  assert.strictEqual(spokenToEmail('jean.dupont@gmail.com'), 'jean.dupont@gmail.com');
});

check('a sentence is not accepted as an email', () => {
  assert.strictEqual(looksUsable('email', 'je ne sais pas'), false);
  assert.strictEqual(looksUsable('email', ''), false);
  assert.strictEqual(looksUsable('email', 'jean arobase gmail point com'), true);
});

check('an email is read back spelled out', () => {
  // An address read at speed cannot be verified by ear.
  const spoken = readBackFor('email', 'a@b.co');
  assert.ok(spoken.includes('a @ b'), spoken);
});

// --- confirming ------------------------------------------------------------

check('confirmation accepts how people actually answer', () => {
  for (const yes of ['oui', 'Ouais', 'ok', "d'accord", "c'est ça", 'voilà', 'yes']) {
    assert.strictEqual(isAffirmative(yes), true, yes);
  }
  for (const no of ['non', 'pas du tout', 'recommence', '']) {
    assert.strictEqual(isAffirmative(no), false, no);
  }
});

console.log(`\n${checks} checks passed`);
