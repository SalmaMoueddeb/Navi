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
 *   1. `onDevice: true` for secrets. This USED TO BE `false`, so password audio
 *      went to cloud STT and the resulting text was then POSTed to a server LLM
 *      by `correctAuthField` — in a backend whose own docstring promises it
 *      never accepts password audio and never logs password contents. The
 *      /correct path walked around both. The secret stays on the phone now.
 *   2. `readBack: false` — a password is never spoken back. Length confirmation
 *      is used instead (`passwordLengthConfirm`).
 *   3. `spokenToPassword` does the whole normalisation deterministically:
 *      digit sequences, composed numbers, spoken symbols and case markers. That
 *      is what makes rule 1 free rather than a downgrade — the LLM prompt it
 *      replaces claimed exactly this and nothing more.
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

/** Shorter than this and it is a mishearing, not a password. */
const MIN_PASSWORD_CHARS = 4;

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
  for (const field of fieldsFor(mode)) {
    const value = values[field];
    if (typeof value === 'string' && value.trim()) continue;

    const secret = SECRET_FIELDS.has(field);
    const say = PROMPTS[field];

    return {
      done: false,
      field,
      say,
      listen: true,
      // ON-DEVICE FOR SECRETS. This was `false` for every field including the
      // password, so the audio went to cloud STT and `correctAuthField` then
      // POSTed the resulting password TEXT to a server LLM — while
      // `routers/voice.py`'s own docstring says it never accepts password audio
      // and never logs password contents. The /correct path walked around both.
      //
      // The deterministic conversion above now covers what that prompt claimed
      // to do (digits, tens, « deux mille vingt-quatre », symbols, « majuscule
      // »), so nothing is lost by keeping the secret on the phone — and two
      // implementations of the same normalisation would have disagreed anyway.
      // AND ONLY WHEN THE DEVICE CAN. `onDeviceReady: false` means there is no
      // local recogniser; insisting would leave someone who cannot type a long
      // password on a phone keyboard with no way in at all, which is the exact
      // person voice auth exists for. Cloud STT is the fallback — but
      // `correctAuthField` stays off for secrets either way, so the password
      // text never reaches an LLM regardless of which recogniser heard it.
      onDevice: secret && onDeviceReady !== false,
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

/**
 * French number words → digits.
 *
 * UNITS ONLY WAS NOT ENOUGH. The table stopped at `neuf`, so « quinze »,
 * « trente-quatre » and « deux mille vingt-quatre » — the shape of almost every
 * real password with a year in it — came through as words and were typed
 * literally into the field. The user then discovered it at a failed login,
 * which is the worst possible moment.
 */
const FR_UNITS = {
  zero: 0, zéro: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5,
  six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, treize: 13,
  quatorze: 14, quinze: 15, seize: 16,
};

const FR_TENS = {
  vingt: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60,
  septante: 70, octante: 80, huitante: 80, nonante: 90,
};

/** Kept for callers that only need the 0–9 mapping. */
const FR_DIGIT_WORDS = Object.fromEntries(
  Object.entries(FR_UNITS)
    .filter(([, value]) => value <= 9)
    .map(([word, value]) => [word, String(value)])
);

/**
 * Spoken punctuation and case, which the deterministic path did not handle at
 * all — only the server prompt claimed to, and that prompt is the thing this
 * work removes from the password path.
 */
const FR_SYMBOLS = {
  point: '.',
  virgule: ',',
  tiret: '-',
  'tiret du six': '-',
  'trait dunion': '-',
  underscore: '_',
  'tiret bas': '_',
  'tiret du huit': '_',
  arobase: '@',
  arrobase: '@',
  at: '@',
  etoile: '*',
  astérisque: '*',
  asterisque: '*',
  diese: '#',
  dièse: '#',
  hashtag: '#',
  pourcent: '%',
  'point dexclamation': '!',
  'point interrogation': '?',
  'point dinterrogation': '?',
  dollar: '$',
  euro: '€',
  plus: '+',
  egal: '=',
  égal: '=',
  slash: '/',
  antislash: '\\',
  'deux points': ':',
  'point virgule': ';',
  parenthese: '(',
  espace: ' ',
};

/** « majuscule A » → « A ». */
const UPPER_MARKERS = ['majuscule', 'maj', 'capitale', 'grand'];
const LOWER_MARKERS = ['minuscule', 'min', 'petit'];

/** Accent-free, punctuation-free, lowercase form of one spoken token. */
function bareToken(token) {
  return String(token || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** Is this token part of a spoken number? */
function isNumberWord(token) {
  const b = bareToken(token);
  return (
    FR_UNITS[b] != null ||
    FR_TENS[b] != null ||
    b === 'cent' ||
    b === 'cents' ||
    b === 'mille' ||
    b === 'milles'
  );
}

/**
 * A run of number words → one number.
 *
 * « deux mille vingt quatre » → 2024, « quarante deux » → 42,
 * « soixante quinze » → 75. Handles the hyphenated forms because the caller
 * splits on hyphens first.
 */
function foldNumberWords(tokens) {
  // « un deux trois quatre » IS NOT 10.
  //
  // Spoken digits in a password are a sequence, one character each; spoken
  // NUMBERS are composed. The difference is whether anything bigger than nine
  // appears: « quarante-deux » is 42, « deux mille vingt-quatre » is 2024, but
  // four units in a row is 1234. Summing them, as a single composition rule
  // does, produced "10" for the most common password shape there is.
  const units = tokens.filter((token) => token !== 'et');
  if (units.length > 1 && units.every((token) => FR_UNITS[token] != null && FR_UNITS[token] <= 9)) {
    return units.map((token) => String(FR_UNITS[token])).join('');
  }

  let total = 0;
  let current = 0;
  let seen = false;

  for (const token of tokens) {
    if (token === 'et') continue;
    if (token === 'cent' || token === 'cents') {
      current = (current || 1) * 100;
      seen = true;
    } else if (token === 'mille' || token === 'milles') {
      total += (current || 1) * 1000;
      current = 0;
      seen = true;
    } else if (FR_TENS[token] != null) {
      current += FR_TENS[token];
      seen = true;
    } else if (FR_UNITS[token] != null) {
      current += FR_UNITS[token];
      seen = true;
    } else {
      return null;
    }
  }

  return seen ? String(total + current) : null;
}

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

  // Hyphens join number words (« trente-quatre ») and are also a spoken
  // symbol in their own right, so they are split before tokenising.
  text = text
    .replace(/[,;:…]+/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = text.split(/\s+/).filter(Boolean);
  if (!tokens.length) return '';

  const out = [];
  let pendingCase = null;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const b = bareToken(token);

    // « majuscule » / « minuscule » apply to the NEXT token.
    if (UPPER_MARKERS.includes(b)) { pendingCase = 'upper'; continue; }
    if (LOWER_MARKERS.includes(b)) { pendingCase = 'lower'; continue; }

    // Two-word symbols first — « tiret bas » must not be read as « tiret ».
    const pair = (b + ' ' + bareToken(tokens[i + 1] || '')).trim();
    if (FR_SYMBOLS[pair]) { out.push(FR_SYMBOLS[pair]); i += 1; continue; }
    if (FR_SYMBOLS[b]) { out.push(FR_SYMBOLS[b]); continue; }

    if (/^\d+$/.test(b)) { out.push(b); continue; }

    if (isNumberWord(token)) {
      // Take the whole run of number words at once, so « deux mille vingt
      // quatre » becomes 2024 rather than 2, 1000, 20, 4.
      const run = [];
      let j = i;
      while (j < tokens.length && (isNumberWord(tokens[j]) || bareToken(tokens[j]) === 'et')) {
        run.push(bareToken(tokens[j]));
        j += 1;
      }

      // THE ARTICLE GUARD — the one real case the old all-or-nothing rule
      // existed to protect. « un » before an ordinary word is French, not a
      // digit: « un mot de passe long » must not become « 1motdepasselong ».
      const nextToken = tokens[j];
      const isBareArticle =
        run.length === 1 &&
        (run[0] === 'un' || run[0] === 'une') &&
        nextToken != null &&
        !isNumberWord(nextToken) &&
        !FR_SYMBOLS[bareToken(nextToken)];

      if (!isBareArticle) {
        const folded = foldNumberWords(run);
        if (folded != null) {
          out.push(folded);
          i = j - 1;
          continue;
        }
      }
    }

    let word = token.replace(/[,;:…]+/g, '').trim();
    if (pendingCase === 'upper') word = word.toUpperCase();
    else if (pendingCase === 'lower') word = word.toLowerCase();
    pendingCase = null;
    if (word) out.push(word);
  }

  // A dictated password has no spaces unless the user said « espace ».
  return out.join('').trim();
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
    // DELIBERATELY NOT A MINIMUM LENGTH. Raising this to 4 was tried and
    // reverted: rejecting a short hearing here is indistinguishable, from the
    // user's side, from rejecting their actual password, and would loop asking
    // for something they had already said correctly. The safeguard for a
    // mis-hearing is `passwordLengthConfirm`, which tells them how many
    // characters were heard before anything is submitted.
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

function isNegative(raw) {
  const normalized = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  return /^(non|nan|no|nope|pas ca|incorrect|faux)(\s|$|[.!,])/.test(normalized);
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

/** Ask before dictating email/password — voice is offered, never imposed. */
function consentPromptFor(mode = 'login') {
  return mode === 'register'
    ? 'Voulez-vous créer votre compte à la voix ? Dites oui pour commencer, ou non pour utiliser le clavier.'
    : 'Voulez-vous vous connecter à la voix ? Dites oui pour commencer, ou non pour utiliser le clavier.';
}

function consentRetryPrompt() {
  return 'Souhaitez-vous utiliser la voix ? Dites oui ou non.';
}

function consentDeclinedMessage() {
  return "D'accord. Utilisez les champs à l'écran, ou appuyez sur « Faire à la voix » quand vous voulez réessayer.";
}

/** Explicit refusal or a request to type instead of dictating. */
function declinedVoiceConsent(raw) {
  return isNegative(raw) || isTypingRequest(raw);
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
  consentPromptFor,
  consentRetryPrompt,
  consentDeclinedMessage,
  declinedVoiceConsent,
  fieldsFor,
  SECRET_FIELDS,
  LOGIN_FIELDS,
  REGISTER_FIELDS,
  PROMPTS,
};
