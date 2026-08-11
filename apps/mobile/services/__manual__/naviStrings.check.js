/**
 * NAVI — the two dictionaries have to stay the same shape.
 *
 * WHY THIS EXISTS. Adding a block of strings to the wrong language object is a
 * silent failure: JavaScript is happy to hold `'chat.placeholder'` twice in one
 * literal, the later value simply wins, and the result is a French user reading
 * "Ask me anything…". It happened while these very keys were being added, and
 * nothing caught it — not lint, not the bundle, not the type checker. The only
 * symptom would have been on a screen, in a language most reviewers do not read.
 *
 * So parity is asserted rather than trusted. `en` may not drift ahead of `fr`
 * either: French is the source language, and a key that exists only in English
 * is a string no French user can ever see.
 */

const assert = require('node:assert');
const { STRINGS, LANGUAGES, translate, translatorFor } = require('../../constants/naviStrings');

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`  ok  ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`  FAIL ${name}\n       ${error.message}`);
  }
}

check('every language in LANGUAGES has a dictionary', () => {
  for (const lang of LANGUAGES) {
    assert.ok(STRINGS[lang], `no dictionary for ${lang}`);
  }
});

check('fr and en carry exactly the same keys', () => {
  const fr = Object.keys(STRINGS.fr).sort();
  const en = Object.keys(STRINGS.en).sort();
  const missingInEn = fr.filter((k) => !(k in STRINGS.en));
  const missingInFr = en.filter((k) => !(k in STRINGS.fr));
  assert.deepStrictEqual(
    missingInEn,
    [],
    `keys missing from en: ${missingInEn.join(', ')}`
  );
  assert.deepStrictEqual(
    missingInFr,
    [],
    `keys in en that no French user can see: ${missingInFr.join(', ')}`
  );
});

check('no empty strings — a blank label is worse than an untranslated one', () => {
  for (const lang of LANGUAGES) {
    for (const [key, value] of Object.entries(STRINGS[lang])) {
      assert.ok(typeof value === 'string', `${lang}.${key} is not a string`);
      assert.ok(value.trim().length > 0, `${lang}.${key} is empty`);
    }
  }
});

check('placeholders match between languages', () => {
  const slots = (s) => (s.match(/\{(\w+)\}/g) || []).sort().join(',');
  for (const key of Object.keys(STRINGS.fr)) {
    assert.strictEqual(
      slots(STRINGS.en[key]),
      slots(STRINGS.fr[key]),
      // A translation that drops `{name}` renders a greeting with no name in
      // it; one that invents a slot renders a literal `{whatever}` on screen.
      `${key}: fr has "${slots(STRINGS.fr[key])}", en has "${slots(STRINGS.en[key])}"`
    );
  }
});

check('an unknown key falls back to French, then to the key itself', () => {
  assert.strictEqual(translate('en', 'compte.row.language'), 'Language');
  // Unknown language → French, not a crash.
  assert.strictEqual(translate('de', 'compte.row.language'), 'Langue');
  // Unknown key → the key, so it is visibly a bug rather than a blank.
  assert.strictEqual(translate('fr', 'no.such.key'), 'no.such.key');
});

check('interpolation fills slots and leaves unknown ones alone', () => {
  const en = translatorFor('en');
  assert.strictEqual(
    en('nav.greeting.named', { hello: 'Good evening', name: 'Brahim' }),
    'Good evening Brahim'
  );
  // A missing param must not become the word "undefined" mid-sentence.
  assert.ok(en('nav.greeting.named', {}).includes('{name}'));
  assert.ok(en('nav.greeting.named', { name: 'Brahim' }).includes('{hello}'));
});

check('French says Bonjour twice where English says two different things', () => {
  // Not a typo and not duplication: French has one greeting for morning and
  // afternoon, English has two. This is the reason the greeting is keyed by
  // time of day rather than by the greeting word itself.
  assert.strictEqual(STRINGS.fr['time.morning'], STRINGS.fr['time.afternoon']);
  assert.notStrictEqual(STRINGS.en['time.morning'], STRINGS.en['time.afternoon']);
  // « Bonne nuit » is a farewell; late night keeps the evening greeting.
  assert.strictEqual(STRINGS.fr['time.night'], STRINGS.fr['time.evening']);
});

check('language names are never translated', () => {
  // Someone looking for their language looks for its own name; "French" is the
  // one label a French speaker may be unable to read.
  assert.strictEqual(STRINGS.en['compte.lang.fr'], 'Français');
  assert.strictEqual(STRINGS.fr['compte.lang.en'], 'English');
});

if (failures > 0) {
  console.error(`\n${failures} naviStrings check(s) failed`);
  process.exit(1);
}
console.log(`\n${Object.keys(STRINGS.fr).length} keys, both languages in step`);
