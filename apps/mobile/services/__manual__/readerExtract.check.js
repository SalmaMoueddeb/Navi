/**
 * NAVI — Reader Mode takes the article out, or admits it found none.
 *
 * WHY A SECOND MODE. Adapting a page in place is the right default, but it can
 * only push against what the site already does — its own `!important` rules,
 * its scripts re-applying styles, its layout. On a dense article that fight is
 * visible. Reading the text onto a surface Navi owns ends the fight.
 *
 * THE FAILURE THAT MATTERS is not "the Reader was mediocre", it is "the Reader
 * opened empty". An empty screen is indistinguishable from a crash for someone
 * who cannot easily tell which, and cannot easily recover. So `ok` is not "did
 * the script run" — it is "is there an article here", and everything below is
 * about that boundary.
 *
 * Run: node services/__manual__/readerExtract.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// THE MODULE IS EVALUATED, NOT READ. A first version of this harness matched
// the template literal out of the source text and ran that — so the script
// under test still contained `\\s+`, which as a regex is a literal backslash
// followed by "s" and matches no whitespace at all. Everything passed except
// the one check that happened to depend on it. Evaluating the module gives the
// cooked string, which is exactly what `injectJavaScript` sends to the WebView.
const source = fs
  .readFileSync(
    path.join(__dirname, '../../components/webview/naviInjectedScripts.js'),
    'utf8'
  )
  .replace(/^import\s+.*$/gm, '')
  .replace(/^export\s+/gm, '');

const moduleBox = {
  module: { exports: {} },
  exports: {},
  console,
  // The imports the module has, supplied rather than resolved: `@/` is a Metro
  // alias node knows nothing about.
  DARK: require('../../constants/naviPalette').DARK,
  // The root picker, shared with `buildAdaptationScript` so Adapter and Lecture
  // can never disagree about which node is the article.
  READING_ROOTS_JS: require('../../components/webview/readingRoots')
    .READING_ROOTS_JS,
};
vm.createContext(moduleBox);
vm.runInContext(
  `${source}\n;module.exports = { READER_EXTRACT_SCRIPT, READER_EXTRACT_CHANNEL };`,
  moduleBox
);
const { READER_EXTRACT_SCRIPT, READER_EXTRACT_CHANNEL } = moduleBox.module.exports;
assert.ok(READER_EXTRACT_SCRIPT, 'READER_EXTRACT_SCRIPT not exported');
const SCRIPT = READER_EXTRACT_SCRIPT;

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

// --- a DOM small enough to reason about -------------------------------------

function el(tag, text, children = [], attrs = {}) {
  const node = {
    tagName: tag.toUpperCase(),
    _text: text || '',
    children,
    parentElement: null,
    _attrs: attrs,
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
  };
  children.forEach((c) => {
    c.parentElement = node;
  });
  Object.defineProperty(node, 'innerText', {
    get() {
      if (node._text) return node._text;
      return node.children.map((c) => c.innerText).join('\n');
    },
  });
  node.closest = (sel) => {
    let cur = node;
    while (cur) {
      if (matches(cur, sel)) return cur;
      cur = cur.parentElement;
    }
    return null;
  };
  node.querySelectorAll = (sel) => descendants(node).filter((d) => matches(d, sel));
  node.querySelector = (sel) => node.querySelectorAll(sel)[0] || null;
  return node;
}

function descendants(node) {
  const out = [];
  (function walk(n) {
    n.children.forEach((c) => {
      out.push(c);
      walk(c);
    });
  })(node);
  return out;
}

/** Only what the script actually uses: tag names, [role="main"]. */
function matches(node, selector) {
  return selector.split(',').some((raw) => {
    const part = raw.trim();
    const roleMatch = part.match(/^\[role="(.+)"\]$/);
    if (roleMatch) return node.getAttribute('role') === roleMatch[1];
    return node.tagName === part.toUpperCase();
  });
}

function run(bodyChildren, { title = 'Titre de la page' } = {}) {
  const body = el('body', '', bodyChildren);
  let message = null;
  const doc = {
    body,
    title,
    querySelector: (sel) => body.querySelectorAll(sel)[0] || null,
    querySelectorAll: (sel) => body.querySelectorAll(sel),
  };
  const sandbox = {
    document: doc,
    location: { href: 'https://example.fr/article' },
    window: {
      ReactNativeWebView: {
        postMessage: (m) => {
          message = JSON.parse(m);
        },
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(SCRIPT, sandbox);
  return message;
}

const LONG = 'Le texte de cet article administratif est suffisamment long pour compter comme du contenu réel. '.repeat(4);

// --- the article --------------------------------------------------------------

check('an article under <main> comes out as ordered blocks', () => {
  const out = run([
    el('nav', 'Accueil Contact Recherche'),
    el('main', '', [
      el('h1', 'Titre de l’article'),
      el('p', LONG),
      el('p', LONG),
    ]),
  ]);
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.blocks[0].kind, 'heading');
  assert.strictEqual(out.blocks[0].text, 'Titre de l’article');
  assert.strictEqual(out.blocks.length, 3);
});

check('the nav is not in the article', () => {
  // It is outside the reading root, which is the whole reason to pick a root.
  const out = run([
    el('nav', 'Accueil Contact Recherche'),
    el('main', '', [el('h1', 'Titre'), el('p', LONG)]),
  ]);
  const all = out.blocks.map((b) => b.text).join(' ');
  assert.ok(!all.includes('Accueil Contact'), 'chrome leaked into the article');
});

check('[role="main"] counts as main', () => {
  const out = run([
    el('div', '', [el('h1', 'Titre'), el('p', LONG)], { role: 'main' }),
  ]);
  assert.strictEqual(out.ok, true);
});

check('a nested article is read once, not once per root', () => {
  // `pickReadingRoots` skips articles inside another article. If it did not,
  // the inner one would be a root as well and its paragraph would appear twice
  // — the visible symptom that made the Reader look broken.
  const inner = el('article', '', [el('p', `Encadré. ${LONG}`)]);
  const outer = el('article', '', [el('h1', 'Titre'), el('p', LONG), inner]);
  const out = run([outer]);

  const texts = out.blocks.map((b) => b.text);
  assert.strictEqual(new Set(texts).size, texts.length, 'a block was emitted twice');
  assert.ok(
    texts.some((t) => t.startsWith('Encadré')),
    'nested content is still part of the article'
  );
});

check('two paragraphs that genuinely say the same thing are both kept', () => {
  // Dedup-by-text used to drop the second. Losing a paragraph is worse than
  // showing a repetition the page itself contains.
  const out = run([
    el('main', '', [el('h1', 'Titre'), el('p', LONG), el('p', LONG)]),
  ]);
  assert.strictEqual(out.blocks.length, 3);
});

check('a <p> inside an <li> is not read twice', () => {
  // The real duplication source, and the one the structural guard is for.
  const out = run([
    el('main', '', [
      el('h1', 'Titre'),
      el('li', '', [el('p', LONG)]),
    ]),
  ]);
  const bodies = out.blocks.filter((b) => b.text.includes('administratif'));
  assert.strictEqual(bodies.length, 1, 'the text was emitted twice');
});

check('block kinds are distinguished so the view can style them', () => {
  const out = run([
    el('main', '', [
      el('h1', 'Titre'),
      el('h2', 'Sous-titre'),
      el('p', LONG),
      el('li', 'Premier point'),
      el('blockquote', 'Une citation'),
    ]),
  ]);
  const kinds = out.blocks.map((b) => b.kind);
  assert.ok(kinds.includes('heading'));
  assert.ok(kinds.includes('list'));
  assert.ok(kinds.includes('quote'));
  const h1 = out.blocks.find((b) => b.text === 'Titre');
  assert.strictEqual(h1.level, 1, 'heading depth drives the type scale');
});

// --- div soup ------------------------------------------------------------------

check('THE FRENCH WEB: no main, no article — the biggest text block wins', () => {
  const out = run([
    el('div', '', [
      el('div', 'Accueil'),
      el('div', '', [el('h1', 'Titre'), el('p', LONG), el('p', LONG)]),
    ]),
  ]);
  assert.strictEqual(out.ok, true, 'div soup must still be readable');
  assert.ok(out.blocks.some((b) => b.text.includes('administratif')));
});

check('a page of links is not mistaken for an article', () => {
  // Lots of text, almost all of it inside anchors: that is a directory, and
  // opening it as an article would be the Reader lying about what it found.
  const links = [];
  for (let i = 0; i < 60; i += 1) {
    links.push(el('a', `Rubrique numéro ${i} du sommaire général`));
  }
  const out = run([el('div', '', [el('div', '', links)])]);
  assert.strictEqual(out.ok, false);
});

// --- the boundary that matters ------------------------------------------------

check('THE EMPTY SCREEN: a paywalled stub reports ok:false', () => {
  const out = run([
    el('main', '', [el('h1', 'Titre'), el('p', 'Abonnez-vous pour lire la suite.')]),
  ]);
  assert.strictEqual(out.ok, false, 'better a message than an empty Reader');
});

check('an empty page reports ok:false rather than throwing', () => {
  const out = run([]);
  assert.strictEqual(out.ok, false);
  assert.deepStrictEqual(out.blocks, []);
});

check('ok is about content, not about the script having run', () => {
  // One long paragraph is text; it is not an article. Two is the floor.
  const one = run([el('main', '', [el('p', LONG)])]);
  assert.strictEqual(one.ok, false, 'a single block is a teaser, not an article');
  const two = run([el('main', '', [el('h1', 'Titre'), el('p', LONG)])]);
  assert.strictEqual(two.ok, true);
});

// --- what it carries back ------------------------------------------------------

check('the title comes from h1, falling back to the document title', () => {
  const withH1 = run([el('main', '', [el('h1', 'Le vrai titre'), el('p', LONG)])]);
  assert.strictEqual(withH1.title, 'Le vrai titre');

  const withoutH1 = run([el('main', '', [el('p', LONG), el('p', LONG)])], {
    title: 'Titre du document',
  });
  assert.strictEqual(withoutH1.title, 'Titre du document');
});

check('whitespace is collapsed so the view controls the spacing', () => {
  const out = run([
    el('main', '', [el('h1', 'Titre'), el('p', `  ligne\n\n   suivante  ${LONG}`)]),
  ]);
  const p = out.blocks.find((b) => b.kind === 'paragraph');
  assert.ok(!/\s\s/.test(p.text), 'collapsed');
  assert.ok(!p.text.startsWith(' '), 'trimmed');
});

check('everything is bounded', () => {
  const many = [];
  for (let i = 0; i < 500; i += 1) many.push(el('p', `${LONG} ${i}`));
  const out = run([el('main', '', [el('h1', 'Titre'), ...many])]);
  assert.ok(out.blocks.length <= 300, 'block count capped');
  assert.ok(out.blocks.every((b) => b.text.length <= 4000), 'block length capped');
  assert.ok(out.title.length <= 200);
});

check('a broken DOM reports the error instead of hanging the caller', () => {
  // The caller awaits a postMessage; a script that throws without posting would
  // leave it on a timeout with nothing to say.
  const body = el('body', '', []);
  body.querySelectorAll = () => {
    throw new Error('boom');
  };
  let message = null;
  const sandbox = {
    document: {
      body,
      title: '',
      querySelector: () => {
        throw new Error('boom');
      },
      querySelectorAll: () => {
        throw new Error('boom');
      },
    },
    location: { href: 'https://example.fr' },
    window: {
      ReactNativeWebView: { postMessage: (m) => (message = JSON.parse(m)) },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(SCRIPT, sandbox);
  assert.ok(message, 'the caller must always hear back');
  assert.strictEqual(message.ok, false);
  assert.ok(message.error);
});

// --- it must not touch the page ------------------------------------------------

check('extraction changes nothing, so there is nothing to undo', () => {
  // Reader is not an adaptation: the page underneath keeps its styles and its
  // scroll position, and closing the Reader is instant.
  assert.ok(!/setProperty|classList|removeChild|\.style\b/.test(SCRIPT),
    'the extractor must be read-only');
  assert.ok(!/data-navi-prev/.test(SCRIPT));
});

check('chrome inside the article root is skipped', () => {
  assert.ok(SCRIPT.includes('CHROME_SEL'), 'chrome selector list');
  assert.ok(SCRIPT.includes('inChrome'), 'chrome filter');
  assert.ok(/role=.navigation/.test(SCRIPT) || SCRIPT.includes('role="navigation"'));
});

console.log(`\n${checks} checks passed.`);
