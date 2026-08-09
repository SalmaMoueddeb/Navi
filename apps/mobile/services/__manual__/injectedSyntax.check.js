/**
 * NAVI — every injected script must be valid JavaScript.
 *
 * WHY THIS EXISTS. Injected scripts are written inside template literals, and a
 * backtick in a COMMENT inside one ends the string early. The result is not a
 * loud failure: `injectJavaScript` hands the WebView a truncated program, the
 * page throws somewhere the app never sees, and the feature is simply dead. It
 * has happened three times now — in `naviAgentScripts`, then twice while adding
 * comments to `naviInjectedScripts` and `naviAdaptationScripts`.
 *
 * The same silence covers a stray `\s` in a regex: inside a template literal
 * `\s` collapses to `s`, so `/\s+/` becomes `/s+/` — still valid JavaScript,
 * quietly matching the wrong thing. That one needs the doubling test below.
 *
 * This check parses each script the way V8 in the WebView will. It does not run
 * them; it only proves they are whole.
 *
 * Run: node services/__manual__/injectedSyntax.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const BACKTICK = '`';

const FILES = [
  '../../components/webview/naviInjectedScripts.js',
  '../../components/webview/naviAgentScripts.js',
  '../../components/webview/naviAdaptationScripts.js',
];

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

/**
 * Pull out every top-level template literal assigned to a constant, plus the
 * one `buildAdaptationScript` returns. Naive on purpose: a smarter extractor
 * would need the parser this check exists to stand in for.
 */
function templateLiteralsIn(source) {
  const found = [];
  const re = /(?:const\s+\w+\s*=\s*|return\s+)`/g;
  while (re.exec(source)) {
    const open = re.lastIndex - 1;
    // Find the matching close, honouring escaped backticks AND skipping over
    // `${…}` holes — `colorSchemeScript` nests a whole template literal inside
    // one, and stopping at its backtick would extract half a script and then
    // blame the file for not parsing.
    let i = open + 1;
    while (i < source.length) {
      if (source[i] === '\\') {
        i += 2;
        continue;
      }
      if (source[i] === '$' && source[i + 1] === '{') {
        let depth = 1;
        i += 2;
        while (i < source.length && depth > 0) {
          if (source[i] === '{') depth += 1;
          else if (source[i] === '}') depth -= 1;
          i += 1;
        }
        continue;
      }
      if (source[i] === BACKTICK) break;
      i += 1;
    }
    if (i >= source.length) break;
    found.push({ index: open, body: source.slice(open + 1, i) });
    re.lastIndex = i + 1;
  }
  return found;
}

/**
 * `${…}` holes become a literal so the fragment can be parsed on its own.
 *
 * Brace-balanced, because the holes contain object literals
 * (`${JSON.stringify({ … })}`) and a first-`}` match would cut them in half and
 * report a syntax error this check invented itself.
 */
function withHolesFilled(body) {
  let out = '';
  let i = 0;
  while (i < body.length) {
    if (body[i] === '$' && body[i + 1] === '{') {
      let depth = 1;
      let j = i + 2;
      while (j < body.length && depth > 0) {
        if (body[j] === '{') depth += 1;
        else if (body[j] === '}') depth -= 1;
        j += 1;
      }
      out += '0';
      i = j;
      continue;
    }
    out += body[i];
    i += 1;
  }
  return out;
}

for (const rel of FILES) {
  const file = path.join(__dirname, rel);
  const name = path.basename(rel);
  const source = fs.readFileSync(file, 'utf8');
  const literals = templateLiteralsIn(source);

  check(`${name}: injected scripts were found at all`, () => {
    // A zero here would make every check below pass by doing nothing.
    assert.ok(literals.length > 0, 'no template literals extracted');
  });

  check(`${name}: every injected script parses`, () => {
    for (const { index, body } of literals) {
      const line = source.slice(0, index).split('\n').length;
      // Only the page programs — short interpolated fragments are not scripts.
      if (body.length < 200) continue;
      try {
        // Wrapped in a function: some of these literals are fragments spliced
        // into a larger script and legitimately start with `return`. We are
        // testing for truncation and syntax, not for statement placement.
        new vm.Script(`(function(){${withHolesFilled(body)}})`);
      } catch (error) {
        assert.fail(
          `${name}:${line} — the injected script does not parse: ${error.message}\n` +
            'A backtick in a comment inside the template literal is the usual cause.'
        );
      }
    }
  });

  check(`${name}: no backtick inside an injected comment`, () => {
    for (const { index, body } of literals) {
      if (body.length < 200) continue;
      const lines = body.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        const trimmed = lines[i].trim();
        if (!trimmed.startsWith('//') && !trimmed.startsWith('*')) continue;
        assert.ok(
          !trimmed.includes(BACKTICK),
          `${name}:${source.slice(0, index).split('\n').length + i} — ` +
            'a backtick in this comment ends the script early:\n  ' +
            trimmed
        );
      }
    }
  });

  check(`${name}: regex escapes survive the template literal`, () => {
    // `\s` inside a template literal collapses to `s`. Every backslash meant
    // for the page must be written doubled in the source.
    for (const { index, body } of literals) {
      if (body.length < 200) continue;
      // A LONE backslash before a class letter. `\\s` in the source is the
      // correct spelling — the lookbehind is what tells them apart, and getting
      // it wrong makes this check flag every regex that was already right.
      const bad = body.match(/\/[^/\n]*(?<!\\)\\[sdwbSDWB][^/\n]*\/[gimsuy]*/g);
      if (!bad) continue;
      assert.fail(
        `${name}:${source.slice(0, index).split('\n').length} — ` +
          `regex ${bad[0]} lost its escape; write it doubled in the source.`
      );
    }
  });
}

console.log(`\n${checks} checks passed.`);
