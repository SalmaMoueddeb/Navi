/**
 * NAVI — assert that a model's markdown never reaches the user as markdown.
 *
 * Two failures this is written against, both of which shipped:
 *
 *   1. The bubble rendered `**Voici :**` with the asterisks visible.
 *   2. The voice read `[Dr Ben Ali](https://med.tn/x)` out as brackets,
 *      parentheses and a URL, character by character.
 *
 * The cases below are what a French chat model actually emits — headings,
 * bullets, bold, links, the occasional code fence — plus the malformed halves it
 * emits WHILE STREAMING, which is the state every bubble is in for its first
 * second and the state most likely to break a naive parser.
 *
 * Run: node services/__manual__/markdown.check.js
 */

const assert = require('assert');
const {
  parseMarkdown,
  parseInline,
  markdownToSpeech,
  markdownToPlainText,
  spansToText,
} = require('../calculations/markdown');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

/** The styles on a span, as a comparable string. */
function styleOf(span) {
  return [
    span.bold ? 'b' : '',
    span.italic ? 'i' : '',
    span.code ? 'c' : '',
    span.href ? 'link' : '',
  ]
    .filter(Boolean)
    .join('+') || 'plain';
}

// ── Inline ────────────────────────────────────────────────────────────────

check('bold markers are consumed, not rendered', () => {
  const spans = parseInline('Voici **trois** dentistes');
  assert.strictEqual(spansToText(spans), 'Voici trois dentistes');
  const bold = spans.find((span) => span.bold);
  assert.ok(bold, 'expected a bold span');
  assert.strictEqual(bold.text, 'trois');
});

check('italic with underscores and with asterisks', () => {
  for (const source of ['un _mot_ ici', 'un *mot* ici']) {
    const spans = parseInline(source);
    assert.strictEqual(spansToText(spans), 'un mot ici', source);
    assert.ok(spans.some((span) => span.italic && span.text === 'mot'), source);
  }
});

check('a link keeps its label and carries the url out of band', () => {
  const spans = parseInline('Voir [Dr Ben Ali](https://med.tn/dr-ben-ali) pour un RDV');
  assert.strictEqual(spansToText(spans), 'Voir Dr Ben Ali pour un RDV');
  const link = spans.find((span) => span.href);
  assert.strictEqual(link.text, 'Dr Ben Ali');
  assert.strictEqual(link.href, 'https://med.tn/dr-ben-ali');
});

check('a link title is not spoken or shown', () => {
  // `[x](url "titre")` is valid markdown and the title belongs to a tooltip
  // nothing in this app has. It must not end up inside the href.
  const spans = parseInline('[Med](https://med.tn "Le site")');
  assert.strictEqual(spans[0].href, 'https://med.tn');
  assert.strictEqual(spansToText(spans), 'Med');
});

check('code spans are literal — markdown inside them is not parsed', () => {
  const spans = parseInline('tape `**vraiment**` ici');
  assert.strictEqual(spansToText(spans), 'tape **vraiment** ici');
  const code = spans.find((span) => span.code);
  assert.strictEqual(code.text, '**vraiment**');
  assert.ok(!code.bold, 'markdown inside a code span must stay literal');
});

check('styles nest rather than replacing each other', () => {
  const spans = parseInline('**gras et _aussi italique_**');
  const both = spans.find((span) => span.bold && span.italic);
  assert.ok(both, `expected a bold+italic span, got ${spans.map(styleOf).join(', ')}`);
  assert.strictEqual(both.text, 'aussi italique');
});

check('an unclosed marker renders literally instead of eating the message', () => {
  // THE STREAMING CASE. Every reply passes through "**Voici" on its way to
  // "**Voici :**". A parser that treats the opener as an emphasis run makes the
  // rest of the bubble flicker bold as it arrives.
  const spans = parseInline('**Voici la suite qui arrive');
  assert.strictEqual(spansToText(spans), '**Voici la suite qui arrive');
  assert.ok(!spans.some((span) => span.bold));
});

check('arithmetic and snake_case are not emphasis', () => {
  assert.strictEqual(spansToText(parseInline('2 * 3 * 4')), '2 * 3 * 4');
  assert.ok(!parseInline('2 * 3 * 4').some((span) => span.italic));
});

check('a backslash escape shows the character', () => {
  const spans = parseInline('50\\% de \\*réduction\\*');
  assert.strictEqual(spansToText(spans), '50% de *réduction*');
  assert.ok(!spans.some((span) => span.italic));
});

// ── Blocks ────────────────────────────────────────────────────────────────

check('headings become headings, at a level a phone can show', () => {
  const blocks = parseMarkdown('# Titre\n\n#### Sous-titre profond');
  assert.strictEqual(blocks[0].type, 'heading');
  assert.strictEqual(blocks[0].level, 1);
  assert.strictEqual(spansToText(blocks[0].spans), 'Titre');
  // Clamped: six sizes do not fit in a chat bubble.
  assert.strictEqual(blocks[1].level, 3);
});

check('both list flavours parse, with their markers', () => {
  const blocks = parseMarkdown('- premier\n- deuxième\n\n1. un\n2. deux');
  const items = blocks.filter((block) => block.type === 'listItem');
  assert.strictEqual(items.length, 4);
  assert.strictEqual(items[0].marker, '•');
  assert.strictEqual(items[0].ordered, false);
  assert.strictEqual(items[2].marker, '1.');
  assert.strictEqual(items[2].ordered, true);
  assert.strictEqual(spansToText(items[3].spans), 'deux');
});

check('consecutive prose lines join into one paragraph', () => {
  const blocks = parseMarkdown('une phrase\nqui continue\n\nune autre');
  assert.strictEqual(blocks.length, 2);
  assert.strictEqual(spansToText(blocks[0].spans), 'une phrase qui continue');
});

check('a fenced block is code, and its contents are untouched', () => {
  const blocks = parseMarkdown('avant\n\n```js\nconst x = **1**;\n```\n\naprès');
  const code = blocks.find((block) => block.type === 'code');
  assert.strictEqual(code.text, 'const x = **1**;');
  assert.strictEqual(blocks.filter((block) => block.type === 'paragraph').length, 2);
});

check('a table separator row is dropped rather than read as prose', () => {
  const blocks = parseMarkdown('| Nom | Ville |\n| --- | --- |\n| Ben Ali | Tunis |');
  const text = blocks.map((block) => spansToText(block.spans || [])).join(' ');
  assert.ok(!text.includes('---'), `separator leaked: ${text}`);
});

check('empty input produces no blocks at all', () => {
  // The bubble distinguishes "still streaming" from "answered with nothing" by
  // this. A single empty paragraph would collapse the two.
  assert.deepStrictEqual(parseMarkdown(''), []);
  assert.deepStrictEqual(parseMarkdown('   \n  \n'), []);
  assert.deepStrictEqual(parseMarkdown(null), []);
});

// ── Speech ────────────────────────────────────────────────────────────────

check('speech carries no markdown punctuation', () => {
  const spoken = markdownToSpeech(
    '## Vos options\n\n- **Dr Ben Ali** — Tunis\n- *Dr Sfar* — Sousse\n\nLequel ?'
  );
  for (const symbol of ['*', '#', '_', '`', '[', ']']) {
    assert.ok(!spoken.includes(symbol), `"${symbol}" reached the voice: ${spoken}`);
  }
  assert.ok(spoken.includes('Dr Ben Ali'), spoken);
});

check('a link is spoken as its label, never as its url', () => {
  const spoken = markdownToSpeech('Regardez [la fiche du docteur](https://med.tn/x?a=1&b=2).');
  assert.ok(spoken.includes('la fiche du docteur'), spoken);
  assert.ok(!spoken.includes('med.tn'), spoken);
  assert.ok(!spoken.includes('http'), spoken);
});

check('a bare url becomes a phrase, not a spelled-out address', () => {
  const spoken = markdownToSpeech('Allez sur https://med.tn/dentistes pour voir.');
  assert.ok(!spoken.includes('https'), spoken);
  assert.ok(spoken.includes('un lien'), spoken);
});

check('every block ends on a terminator so the voice pauses', () => {
  // Without this the whole reply is one sentence and expo-speech reads a list
  // of five doctors without drawing breath.
  const spoken = markdownToSpeech('# Titre\n\n- un\n- deux\n- trois');
  const parts = spoken.split(' ').filter(Boolean);
  assert.ok(spoken.startsWith('Titre.'), spoken);
  assert.strictEqual((spoken.match(/\./g) || []).length, 4, spoken);
  assert.ok(parts.length >= 4);
});

check('an existing terminator is not doubled', () => {
  const spoken = markdownToSpeech('Bonjour !\n\nÇa va ?');
  assert.ok(!spoken.includes('!.'), spoken);
  assert.ok(!spoken.includes('?.'), spoken);
});

check('code is announced, not dictated', () => {
  const spoken = markdownToSpeech('Voici :\n\n```\nconst x = () => {};\n```');
  assert.ok(!spoken.includes('const'), spoken);
  assert.ok(spoken.includes('bloc de code'), spoken);
});

check('emoji are shown but never spoken', () => {
  const source = 'Parfait ✅ tout est prêt 🎉';
  assert.ok(spansToText(parseMarkdown(source)[0].spans).includes('✅'));
  const spoken = markdownToSpeech(source);
  assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(spoken), spoken);
  assert.ok(spoken.includes('tout est prêt'), spoken);
});

check('speech of an empty or markdown-only reply is empty, not punctuation', () => {
  // `naviVoice.speak('')` is a no-op; `speak('.')` makes the phone say nothing
  // for half a second and then stop, which reads as a bug.
  assert.strictEqual(markdownToSpeech(''), '');
  assert.strictEqual(markdownToSpeech('---'), '');
});

check('plain text keeps the structure a preview needs', () => {
  const plain = markdownToPlainText('# Titre\n\n- un\n- deux');
  assert.strictEqual(plain, 'Titre\nun\ndeux');
});

console.log(`\n${checks} checks passed`);
