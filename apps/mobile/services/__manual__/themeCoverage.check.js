/**
 * Fails when a screen hardcodes a colour instead of taking one from the palette.
 *
 * WHY THIS EXISTS. Before the theme rollout there were 301 colour literals
 * across 22 files, and "Mode sombre" changed exactly one screen. That is worse
 * than having no dark mode, because it reads as broken rather than absent. The
 * literals came back one convenient hex at a time, and nothing objected.
 *
 * This objects. It is a lint rule specific enough to be worth having as its own
 * script: eslint has no idea which of our modules is allowed to name a colour.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');

// Where colours are ALLOWED to be named literally.
const PALETTE_FILES = [
  'constants/naviPalette.js',
  'components/mini-games/theme.js',
  // Third-party brand marks (YouTube red, Facebook blue). Not Navi colours and
  // not adaptable — recolouring a logo makes it a different company's logo —
  // and never used behind text, so the contrast rules do not apply. See the
  // file's own header for why the exemption is this narrow.
  'constants/brandColors.js',
];

const SEARCH_DIRS = ['app', 'components', 'lib', 'services', 'constants', 'hooks'];

// Directories that are not shipped UI.
const SKIP_DIR_PARTS = ['__manual__', '__fixtures__', 'node_modules', 'docs'];

/**
 * Literals that are legitimately not theme colours:
 *   - pure black/white used for shadows and scrims, which are the same in both
 *     schemes because a shadow is an absence of light, not a brand colour;
 *   - `transparent`.
 * Anything else has to come from the palette.
 */
const ALLOWED_LITERALS = new Set(['#000', '#fff', '#000000', '#ffffff']);

const HEX = /#[0-9A-Fa-f]{3,8}\b/g;

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIR_PARTS.includes(entry.name)) continue;
      walk(full, out);
    } else if (/\.(js|jsx|ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function stripCommentsAndStrings(source) {
  // Colours quoted inside comments are documentation, not styling — a comment
  // explaining that #94A3B8 used to fail contrast must not itself fail this.
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const offenders = [];

for (const dirName of SEARCH_DIRS) {
  const dir = path.join(ROOT, dirName);
  if (!fs.existsSync(dir)) continue;

  for (const file of walk(dir)) {
    const relative = path.relative(ROOT, file).split(path.sep).join('/');
    if (PALETTE_FILES.includes(relative)) continue;

    const source = stripCommentsAndStrings(fs.readFileSync(file, 'utf8'));
    const found = (source.match(HEX) || []).filter(
      (hex) => !ALLOWED_LITERALS.has(hex.toLowerCase())
    );

    if (found.length) {
      const unique = [...new Set(found)];
      offenders.push(`  ${relative} — ${found.length} literal(s): ${unique.slice(0, 6).join(', ')}${unique.length > 6 ? '…' : ''}`);
    }
  }
}

assert.strictEqual(
  offenders.length,
  0,
  `Hardcoded colours outside the palette.\n\n${offenders.join('\n')}\n\n` +
    `Take colours from useNaviTheme() (tokens.colors) instead. If a value genuinely\n` +
    `belongs to the design system, add it to constants/naviPalette.js — where\n` +
    `naviPalette.check.js will hold it to a contrast ratio.\n`
);

console.log('themeCoverage.check.js — no hardcoded colours outside the palette');
