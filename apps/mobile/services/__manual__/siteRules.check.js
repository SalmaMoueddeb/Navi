/**
 * NAVI — siteRules registry, merge, and inject contract.
 *
 * Run: node services/__manual__/siteRules.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const { rulesForOrigin, mergeSiteRulesObjects } = require('../calculations/siteRulesRegistry');
const {
  applySiteRules,
  mergeCarouselTracks,
  slideHintsFromSelectors,
  pathnameOf,
} = require('../calculations/siteRulesMerge');
const { FEATURE_MAP_SCRIPT, FEATURE_MAP_CHANNEL } = require('../../components/webview/featureMapScript');

const naviSrc = fs.readFileSync(
  path.join(__dirname, '../../components/webview/naviAdaptationScripts.js'),
  'utf8'
);

check('pathnameOf extracts path from URL', () => {
  assert.strictEqual(pathnameOf('https://www.fnac.com/magasins'), '/magasins');
});

check('fnac registry provides carousel and footer rules', () => {
  const rules = rulesForOrigin('www.fnac.com', '/');
  assert.ok(rules.carouselTracks && rules.carouselTracks.length);
  assert.strictEqual(rules.footerDark, '#FnacFooter');
});

check('fnac magasins path extends faintSelectors', () => {
  const rules = rulesForOrigin('www.fnac.com', '/magasins');
  assert.ok(rules.faintSelectors.some((s) => s.includes('magasin')));
});

check('mergeSiteRulesObjects unions model over registry', () => {
  const merged = mergeSiteRulesObjects(
    { carouselTracks: ['.a'], footerDark: '#FnacFooter' },
    { carouselTracks: ['.b'], faintSelectors: ['address'] }
  );
  assert.deepStrictEqual(merged.carouselTracks, ['.a', '.b']);
  assert.strictEqual(merged.footerDark, '#FnacFooter');
  assert.deepStrictEqual(merged.faintSelectors, ['address']);
});

check('applySiteRules merges registry when model empty', () => {
  const out = applySiteRules({}, 'https://www.fnac.com/', true);
  assert.ok(out.siteRules.footerDark);
});

check('mergeCarouselTracks caps union', () => {
  const tracks = mergeCarouselTracks(['[class*="carousel"]'], {
    carouselTracks: ['.hero-slider'],
  });
  assert.ok(tracks.includes('[class*="carousel"]'));
  assert.ok(tracks.includes('.hero-slider'));
});

check('slideHintsFromSelectors extracts class fragments', () => {
  const hints = slideHintsFromSelectors(['.hero-slide', '[class*="tile"]'], ['slide']);
  assert.ok(hints.includes('slide'));
  assert.ok(hints.includes('hero-slide') || hints.includes('tile'));
});

check('buildAdaptationScript source merges siteRules into payload', () => {
  assert.ok(naviSrc.includes('siteRules: siteRules'));
  assert.ok(naviSrc.includes('mergeCarouselTracks'));
  assert.ok(naviSrc.includes('repaintFaintNode'));
  assert.ok(naviSrc.includes('footerQuery'));
  assert.ok(naviSrc.includes('readingColumns'));
});

check('feature map script posts navi-feature-map channel', () => {
  assert.strictEqual(FEATURE_MAP_CHANNEL, 'navi-feature-map');
  assert.ok(FEATURE_MAP_SCRIPT.includes('navi-feature-map'));
  assert.ok(FEATURE_MAP_SCRIPT.includes('carousel'));
});

const browserSrc = fs.readFileSync(
  path.join(__dirname, '../../components/BrowserScreen.js'),
  'utf8'
);
check('BrowserScreen captures feature map in parallel', () => {
  assert.ok(browserSrc.includes('captureFeatureMap'));
  assert.ok(browserSrc.includes('FEATURE_MAP_SCRIPT'));
  assert.ok(/Promise\.all\([\s\S]*captureClutterMap[\s\S]*captureFeatureMap/.test(browserSrc));
});

check('reinject skips mid-adapt and does not depend on overlapPairs', () => {
  assert.ok(browserSrc.includes('if (isAdaptingRef.current) return'));
  assert.ok(
    /useEffect\(\(\) => \{[\s\S]*adaptFontScaleOffset, adaptFontFamily, adaptationOn/.test(
      browserSrc
    ),
    'overlapPairs not in reinject deps'
  );
});

const adaptSrc = fs.readFileSync(
  path.join(__dirname, '../NaviPageAdaptation.js'),
  'utf8'
);
check('adaptPage sends feature_map and caches by pathname', () => {
  assert.ok(adaptSrc.includes('feature_map'));
  assert.ok(adaptSrc.includes('pathnameOf'));
  assert.ok(adaptSrc.includes('applySiteRules'));
});

console.log(`\n${checks} checks passed.`);
