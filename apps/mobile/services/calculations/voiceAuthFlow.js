/**
 * NAVI — signing in by voice, one field at a time.
 *
 * WHY THIS SCREEN AND NOT ANOTHER. The auth screen has the most typing and the
 * smallest targets in the whole app, on the one surface a user meets before any
 * adaptation has been applied to it. It already SPOKE — `authGreeting`,
 * `authFieldFocus`, `authSuccess` — and never listened, so the voice work from
 * round 1 stopped one screen short of where it was needed most.
 *
 * WHY THE SEQUENCE IS A PURE FUNCTION. Everything hard here is ordering: which
 * field is next, what to say, whether to open the microphone, when it is done.
 * That is all decidable from state, and putting it in a component would make it
 * testable only by driving a real recogniser on a real phone. `npm run check`
 * exercises the whole conversation in milliseconds.
 *
 * THE PASSWORD. Dictation IS allowed — a deliberate decision, recorded here
 * because it is the kind of thing a later reader will assume was an oversight:
 * a user who cannot type a long password on a phone keyboard is otherwise locked
 * out of their own account. Rules enforced by the step this module emits:
 *
 *   1. `onDevice: false` — listen like email (cloud STT OK); longer silence on
 *      the caller so slow dictation is not cut off.
 *   2. `readBack: false` — a password is never spoken back. Length confirmation
 *      is used instead (`passwordLengthConfirm`).
 */

/** Fields a login needs, in the order a person expects to be asked. */
const LOGIN_FIELDS = ['email', 'password'];

/** Register asks for a name first — it is the easiest one to say, and it warms up. */
const REGISTER_FIELDS = ['name', 'email', 'password'];

const PROMPTS = {
  name: 'Comment vous appelez-vous ?',
  email:
    'Quelle est votre adresse email ? Dictez-la lentement, lettre par lettre si besoin.',
  password:
    'Maintenant, votre mot de passe. Dictez-le, ou dites « taper » pour utiliser le clavier.',
};

/** Which fields are secret. Drives read-back (never speak secrets). */
const SECRET_FIELDS = new Set(['password']);

function fieldsFor(mode) {
  return mode === 'register' ? REGISTER_FIELDS : LOGIN_FIELDS;
}

/**
 * The next thing Navi should do.
 *
 * @returns {{done: boolean, field?: string, say?: string, listen?: boolean,
 *            onDevice?: boolean, readBack?: boolean, secret?: boolean,
 *            confirmLength?: boolean}}
 */
function nextStep({ mode = 'login', values = {}, onDeviceReady = true } = {}) {
  void onDeviceReady;
  for (const field of fieldsFor(mode)) {
    const value = values[field];
    if (typeof value === 'string' && value.trim()) continue;

    const secret = SECRET_FIELDS.has(field);
    // Password is dictated like email (cloud STT OK) — never read back.
    const say = PROMPTS[field];

    return {
      done: false,
      field,
      say,
      listen: true,
      onDevice: false,
      readBack: !secret,
      // Password: confirm by length only — never speak the secret.
      confirmLength: secret,
      secret,
    };
  }

  return { done: true, say: 'Parfait, je vous connecte.' };
}

/**
 * Strip spoken filler before the secret ("mon mot de passe est soleil2024").
 */
function stripSpokenPassword(raw) {
  let text = String(raw || '').trim();
  if (!text) return '';
  text = text.replace(
    /^(mon\s+)?mot\s+de\s+passe\s+(est|c['’]est)\s+/i,
    ''
  );
  text = text.replace(/^password\s+(is\s+)?/i, '');
  text = text.replace(/^c['’]est\s+/i, '');
  return text.trim();
}

/** French digit words → 0–9 (units only; no invention of missing digits). */
const FR_DIGIT_WORDS = {
  zero: '0',
  zéro: '0',
  un: '1',
  une: '1',
  deux: '2',
  trois: '3',
  quatre: '4',
  cinq: '5',
  six: '6',
  sept: '7',
  huit: '8',
  neuf: '9',
};

/**
 * Password as STT renders it → usable secret.
 * « un deux trois quatre » / « 1 2 3 4 » → « 1234 »
 * Does not invent characters; leaves letters/symbols as spoken.
 * Number-words are only converted when the whole utterance is digits/digit-words
 * (so « un mot de passe long » is not mangled into « 1 mot… »).
 */
function spokenToPassword(raw) {
  let text = stripSpokenPassword(raw);
  if (!text) return '';

  text = text.replace(/[,;:…]+/g, ' ').replace(/\s+/g, ' ').trim();
  const tokens = text.split(/\s+/).filter(Boolean);
  if (!tokens.length) return '';

  const analyzed = tokens.map((token) => {
    const bare = token
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    if (/^\d+$/.test(bare)) return { kind: 'digit', value: bare, raw: token };
    const asDigit = bare
      ? FR_DIGIT_WORDS[bare] || FR_DIGIT_WORDS[token.toLowerCase()]
      : null;
    if (asDigit) return { kind: 'digit', value: asDigit, raw: token };
    return { kind: 'other', value: token.replace(/[,;:…]+/g, '').trim(), raw: token };
  });

  if (analyzed.every((t) => t.kind === 'digit')) {
    return analyzed.map((t) => t.value).join('');
  }

  // Mixed / letter passwords: keep tokens, only collapse spaces between ASCII digits.
  return analyzed
    .map((t) => t.value)
    .filter(Boolean)
    .join(' ')
    .replace(/(\d)\s+(?=\d)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function looksUsable(field, raw) {
  const value =
    field === 'password'
      ? spokenToPassword(raw)
      : String(raw || '').trim();
  if (!value) return false;

  if (field === 'email') {
    const email = spokenToEmail(value);
    return email.includes('@') && email.includes('.');
  }
  if (field === 'password') {
    return value.length >= 1;
  }
  return value.length >= 2;
}

/**
 * An address as a recogniser renders it, turned back into an address.
 * « jean point dupont arobase g mail point com » → jean.dupont@gmail.com
 */
function spokenToEmail(raw) {
  let text = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  text = text
    // Never match bare "a" — it appears inside names (jean) and domains (gmail).
    .replace(/\s*(arobase|arrobase|arobas|at|chez)\s+/gi, '@')
    .replace(/\s+(arobase|arrobase|arobas|at|chez)\s*/gi, '@')
    .replace(/\s*(point|dot|points)\s+/gi, '.')
    .replace(/\s+(point|dot|points)\s*/gi, '.')
    .replace(/\s*(tiret|trait d'union|dash|moins)\s+/gi, '-')
    .replace(/\s+(tiret|trait d'union|dash|moins)\s*/gi, '-')
    .replace(/\s*(underscore|tiret bas|souligne|underscores)\s+/gi, '_')
    .replace(/\s+(underscore|tiret bas|souligne|underscores)\s*/gi, '_');

  const domainReplacements = {
    'g mail': 'gmail',
    'je mail': 'gmail',
    'gmail': 'gmail',
    'hotmail': 'hotmail',
    'outlook': 'outlook',
    'yahoo': 'yahoo',
    'orange': 'orange',
    'free': 'free',
    'sfr': 'sfr',
    'laposte': 'laposte',
    'la poste': 'laposte',
    'wanadoo': 'wanadoo',
  };

  // Longer keys first so "g mail" wins over "mail".
  for (const spoken of Object.keys(domainReplacements).sort((a, b) => b.length - a.length)) {
    const correct = domainReplacements[spoken];
    const re = new RegExp(`\\b${spoken.replace(/\s+/g, '\\s+')}\\b`, 'gi');
    text = text.replace(re, correct);
  }

  text = text
    .replace(/\s+/g, '')
    .replace(/@@+/g, '@')
    .replace(/\.{2,}/g, '.')
    .replace(/@\./g, '@')
    .replace(/\.@/g, '@')
    .trim();

  return text;
}

/** User asked to type instead of dictate. */
function isTypingRequest(raw) {
  const n = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  return /^(taper|tape|clavier|ecrire|saisir|keyboard)(\s|$|[.!,])/.test(n);
}

/** User finished typing the password. */
function isReadyAfterTyping(raw) {
  const n = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  return /^(pret|fini|termine|cest bon|ok|oui|valider)(\s|$|[.!,])/.test(n);
}

/**
 * Confirm a password WITHOUT speaking it — length only.
 */
function passwordLengthConfirm(value) {
  const len = String(value || '').length;
  if (!len) return null;
  return `J'ai note un mot de passe de ${len} caracteres. C'est correct ?`;
}

function readBackFor(field, value) {
  if (SECRET_FIELDS.has(field)) return null;
  if (field === 'email') {
    return `J'ai note ${String(value).split('').join(' ')}. C'est bien ca ?`;
  }
  return `J'ai note ${value}. C'est bien ca ?`;
}

function isAffirmative(raw) {
  const normalized = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  return /^(oui|ouais|ok|d'accord|c'est ca|exact|exactement|voila|yes|yep|yeah)(\s|$|[.!,])/.test(
    normalized
  );
}

module.exports = {
  nextStep,
  looksUsable,
  spokenToEmail,
  spokenToPassword,
  stripSpokenPassword,
  readBackFor,
  passwordLengthConfirm,
  isTypingRequest,
  isReadyAfterTyping,
  isAffirmative,
  fieldsFor,
  SECRET_FIELDS,
  LOGIN_FIELDS,
  REGISTER_FIELDS,
  PROMPTS,
};
