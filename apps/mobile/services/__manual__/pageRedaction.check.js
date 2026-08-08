/**
 * NAVI — assert that a page cannot carry secrets off the device.
 *
 * This is the check that earns the right to send markup to Agent 6 at all. Every
 * case below is a thing that is genuinely on a page a Navi user will be looking
 * at: a bank login, a checkout form, a half-typed message.
 *
 * Run: node services/__manual__/pageRedaction.check.js
 */

const assert = require('assert');
const {
  redactPageHtml,
  containsSensitiveMarkup,
  hasAnalysableContent,
  MAX_HTML_CHARS,
  REDACTED,
} = require('../calculations/pageRedaction');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

console.log('pageRedaction');

// --- the things that must never survive ------------------------------------

check('a password field is removed entirely, not merely emptied', () => {
  const { html, counts } = redactPageHtml(
    '<form><input type="password" name="pwd" value="hunter2"></form>'
  );
  assert.ok(!/hunter2/.test(html), 'the password value survived');
  assert.ok(!/type\s*=\s*"password"/i.test(html), 'the password field survived');
  assert.strictEqual(counts.droppedFields, 1);
  assert.strictEqual(containsSensitiveMarkup(html), false);
});

check('a card number field is removed by autocomplete hint', () => {
  const { html } = redactPageHtml(
    '<input autocomplete="cc-number" name="n" value="4111111111111111">'
  );
  assert.ok(!/4111/.test(html));
  assert.ok(!/cc-number/.test(html));
});

check('a card number is redacted wherever it appears, even as page text', () => {
  const { html, counts } = redactPageHtml('<p>Votre carte 4111 1111 1111 1111 expire bientot</p>');
  assert.ok(!/4111/.test(html), 'a card number in body text survived');
  assert.ok(html.includes(REDACTED));
  assert.strictEqual(counts.redactedNumbers, 1);
});

check('a CVV field is removed regardless of the attribute carrying the word', () => {
  ['name="cvv"', 'id="cvc"', 'placeholder="CVV"', 'aria-label="code securite"'].forEach((attr) => {
    const { html } = redactPageHtml(`<input ${attr} value="123">`);
    assert.ok(!/value/i.test(html), `survived via ${attr}`);
  });
});

check('French field names are caught as well as English', () => {
  ['name="numero-carte"', 'name="code-pin"', 'name="date-expiration"', 'id="rib"'].forEach((attr) => {
    const { html } = redactPageHtml(`<input ${attr} value="secret">`);
    assert.ok(!/secret/.test(html), `survived via ${attr}`);
  });
});

check('script bodies never travel, because that is where session state lives', () => {
  const { html } = redactPageHtml(
    '<script>window.__USER={token:"eyJhbGciOi"}</script><h1>Bonjour</h1>'
  );
  assert.ok(!/eyJhbGciOi/.test(html), 'an inlined token survived');
  assert.ok(!/<script/i.test(html));
  assert.ok(/Bonjour/.test(html), 'the visible content was lost with it');
});

check('an unclosed script tag drops the remainder rather than leaking it', () => {
  const { html } = redactPageHtml('<h1>Titre</h1><script>var t="eyJhbGciOi"');
  assert.ok(!/eyJhbGciOi/.test(html));
  assert.ok(/Titre/.test(html));
});

check('a half-typed message in a textarea does not travel', () => {
  const { html } = redactPageHtml(
    '<textarea name="msg">je voulais vous dire que mon medecin</textarea>'
  );
  assert.ok(!/medecin/.test(html), 'textarea content survived');
  assert.ok(/<textarea/i.test(html), 'the field itself should remain so the page still parses');
});

check('ordinary input values are stripped even when not sensitive', () => {
  const { html, counts } = redactPageHtml('<input name="ville" value="Villeurbanne">');
  assert.ok(!/Villeurbanne/.test(html));
  assert.strictEqual(counts.strippedValues, 1);
});

check('values are stripped in every quoting style', () => {
  ['value="x1"', "value='x2'", 'value=x3'].forEach((form) => {
    const { html } = redactPageHtml(`<input name="a" ${form}>`);
    assert.ok(!/x[123]/.test(html), `survived as ${form}`);
  });
});

check('comments are dropped, since staging notes and ids hide there', () => {
  const { html } = redactPageHtml('<!-- user_id=41ab session=xyz --><p>Salut</p>');
  assert.ok(!/session=xyz/.test(html));
  assert.ok(/Salut/.test(html));
});

// --- the things that must survive, or the analysis is worthless -------------

check('data-navi-ref survives, because it is how the agent addresses elements', () => {
  const { html } = redactPageHtml('<button data-navi-ref="7">Payer</button>');
  assert.ok(/data-navi-ref="7"/.test(html), 'the ref was lost, so nothing can be clicked');
  assert.ok(/Payer/.test(html), 'the label was lost, so guards cannot classify it');
});

check('labels and headings survive, because they are what gets analysed', () => {
  const { html } = redactPageHtml(
    '<h1>Reserver</h1><label for="d">Ville de depart</label><input id="d" name="d">'
  );
  assert.ok(/Reserver/.test(html));
  assert.ok(/Ville de depart/.test(html));
});

check('a short number is left alone, or every price would vanish', () => {
  const { html } = redactPageHtml('<p>Prix 89 euros, quai 12, train 6607</p>');
  assert.ok(/89/.test(html) && /6607/.test(html), 'ordinary numbers were over-redacted');
});

// --- size and robustness ---------------------------------------------------

check('an oversized page is truncated here rather than rejected by the server', () => {
  const big = `<p>${'a'.repeat(MAX_HTML_CHARS * 2)}</p>`;
  const { html, truncated } = redactPageHtml(big);
  assert.strictEqual(truncated, true);
  assert.ok(html.length <= MAX_HTML_CHARS);
});

check('a custom limit is honoured', () => {
  const { html, truncated } = redactPageHtml('<p>abcdefghij</p>', { maxChars: 5 });
  assert.strictEqual(truncated, true);
  assert.strictEqual(html.length, 5);
});

check('junk input yields empty output instead of throwing', () => {
  [null, undefined, '', 42, {}, []].forEach((input) => {
    const result = redactPageHtml(input);
    assert.strictEqual(result.html, '');
    assert.strictEqual(result.truncated, false);
  });
});

check('containsSensitiveMarkup is stateless across repeated calls', () => {
  // A global regex with /g keeps lastIndex between calls; if that leaks, the
  // second call silently returns the wrong answer. This has to hold, because
  // this function is the last gate before the request goes out.
  const withCard = '<p>4111 1111 1111 1111</p>';
  assert.strictEqual(containsSensitiveMarkup(withCard), true);
  assert.strictEqual(containsSensitiveMarkup(withCard), true);
  assert.strictEqual(containsSensitiveMarkup('<p>ok</p>'), false);
  assert.strictEqual(containsSensitiveMarkup('<p>ok</p>'), false);
});

// --- the realistic composite ----------------------------------------------

check('a real checkout page loses every secret and keeps every affordance', () => {
  const page = `
    <html><head><title>Paiement</title><style>.a{color:red}</style></head>
    <body>
      <script>window.session={jwt:"eyJhbGciOiJIUzI1NiJ9"}</script>
      <h1>Finaliser votre commande</h1>
      <p>Total 89,50 EUR</p>
      <form id="pay">
        <label for="cn">Numero de carte</label>
        <input id="cn" name="cardnumber" autocomplete="cc-number" value="4111111111111111">
        <label for="cv">CVV</label>
        <input id="cv" name="cvv" value="737">
        <label for="nom">Nom</label>
        <input id="nom" name="nom" value="Marie Dupont">
        <button type="submit" data-navi-ref="12">Payer 89,50 EUR</button>
      </form>
    </body></html>`;

  const { html } = redactPageHtml(page);

  assert.ok(!/4111111111111111/.test(html), 'card number survived');
  assert.ok(!/737/.test(html), 'CVV survived');
  assert.ok(!/Marie Dupont/.test(html), 'name survived');
  assert.ok(!/eyJhbGciOiJIUzI1NiJ9/.test(html), 'session token survived');
  assert.strictEqual(containsSensitiveMarkup(html), false);

  // And what the agent needs is all still there.
  assert.ok(/Finaliser votre commande/.test(html));
  assert.ok(/data-navi-ref="12"/.test(html));
  assert.ok(/Payer/.test(html), 'the button label must survive so guards can classify it');
  assert.ok(/Numero de carte/.test(html), 'the label survives; only the value goes');
});

// --- a page that has not loaded yet ----------------------------------------
//
// THE 502s IN THE fnac.com RUN came from sending these. A single-page app
// answers a snapshot as soon as its script is up, which is before its DOM has
// anything in it, so the first analysis carried a bare `<div id="root">`. The
// server refused it, `naviApi` retried the refusal twice more because 5xx reads
// as transient, and it still cost one of the four analyses `analysisPolicy`
// allows per session.
//
// The rule mirrors Agent 6's `admission_error`, and it is deliberately LOOSER
// than the server's: a client that refuses more than the server would silently
// drop pages that are perfectly analysable, and that failure is invisible. Only
// a page with nothing at all in it is kept back.

check('a shell page with no content is not worth sending', () => {
  assert.strictEqual(
    hasAnalysableContent("<html><head></head><body><div id='root'></div></body></html>"),
    false
  );
  assert.strictEqual(hasAnalysableContent('<html><body></body></html>'), false);
  assert.strictEqual(hasAnalysableContent(''), false);
  assert.strictEqual(hasAnalysableContent(null), false);
});

check('an empty title does not count as content', () => {
  assert.strictEqual(
    hasAnalysableContent('<html><head><title>   </title></head><body></body></html>'),
    false
  );
});

check('any one signal is enough — a title', () => {
  assert.strictEqual(
    hasAnalysableContent('<html><head><title>Fnac</title></head><body></body></html>'),
    true
  );
});

check('any one signal is enough — a heading', () => {
  assert.strictEqual(hasAnalysableContent('<body><h1>PC gamer</h1></body>'), true);
  assert.strictEqual(hasAnalysableContent('<body><h3>Nos rayons</h3></body>'), true);
});

check('any one signal is enough — a paragraph', () => {
  assert.strictEqual(hasAnalysableContent('<body><p>Bonjour</p></body>'), true);
});

check('any one signal is enough — a form', () => {
  assert.strictEqual(
    hasAnalysableContent('<body><form><input name="q"></form></body>'), true
  );
});

check('any one signal is enough — an interactive element', () => {
  assert.strictEqual(
    hasAnalysableContent('<body><button data-navi-ref="7">Rechercher</button></body>'),
    true
  );
  assert.strictEqual(hasAnalysableContent('<body><a href="/aide">Aide</a></body>'), true);
});

check('a link too short for the scraper to keep is not a signal on its own', () => {
  // `parse_html` drops anchors whose text is <= 2 characters, so a page whose
  // only anchor is "OK" reaches the server with nothing and is refused there.
  assert.strictEqual(hasAnalysableContent('<body><a href="/x">OK</a></body>'), false);
});

check('the redacted checkout page is still analysable', () => {
  const { html } = redactPageHtml(
    `<html><head><title>Paiement</title></head><body>
      <h1>Finaliser votre commande</h1>
      <form id="pay"><input id="cn" name="cardnumber" value="4111111111111111"></form>
    </body></html>`
  );
  assert.strictEqual(
    hasAnalysableContent(html),
    true,
    'redaction must not make a real page look empty'
  );
});

console.log(`\n${checks} checks passed`);
