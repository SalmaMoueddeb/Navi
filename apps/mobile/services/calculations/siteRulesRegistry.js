/**
 * NAVI — deterministic per-site `siteRules` when the model returns none.
 *
 * Same idea as `pageClutter.js`: a table of known patterns, not a judgement.
 */

/** @typedef {import('./siteRulesTypes').SiteRules} SiteRules */

/**
 * @param {string} origin host, lowercased
 * @param {string} pathname URL path
 * @returns {SiteRules}
 */
function rulesForOrigin(origin, pathname) {
  const host = String(origin || '').toLowerCase();
  const path = String(pathname || '/').toLowerCase();

  if (host.includes('fnac.com')) {
    const rules = {
      carouselTracks: [
        '[aria-roledescription="carousel"]',
        '[class*="carousel"]',
        '[class*="slider"]',
        '[class*="hero"]',
        '[class*="banner"]',
      ],
      carouselSlides: [
        '[class*="slide"]',
        '[class*="item"]',
        '[class*="visual"]',
        '[class*="tile"]',
      ],
      singleRotators: [
        '[class*="hero"] img',
        '[class*="banner"] img',
        '[class*="slideshow"] img',
      ],
      faintSelectors: [
        'address',
        '[class*="address"]',
        '[class*="store"]',
      ],
      footerDark: '#FnacFooter',
      focusRoots: ['main', '[role="main"]'],
      readingColumns: ['main', 'article'],
    };

    if (path.includes('magasin')) {
      rules.faintSelectors = [
        'address',
        '[class*="address"]',
        '[class*="store"]',
        '[class*="magasin"]',
      ];
      rules.focusRoots = ['main', '[class*="store"]', '[class*="magasin"]'];
    }

    return rules;
  }

  return {};
}

/**
 * Merge registry defaults with model rules (model wins on conflicts, union lists).
 * @param {SiteRules} registry
 * @param {SiteRules} model
 * @returns {SiteRules}
 */
function mergeSiteRulesObjects(registry = {}, model = {}) {
  const out = { ...registry };
  const listKeys = [
    'carouselTracks',
    'carouselSlides',
    'singleRotators',
    'focusRoots',
    'faintSelectors',
    'readingColumns',
  ];
  for (const key of listKeys) {
    const a = Array.isArray(registry[key]) ? registry[key] : [];
    const b = Array.isArray(model[key]) ? model[key] : [];
    const seen = new Set();
    const merged = [];
    for (const sel of [...a, ...b]) {
      const text = String(sel || '').trim();
      if (!text || seen.has(text)) continue;
      seen.add(text);
      merged.push(text);
      if (merged.length >= 20) break;
    }
    if (merged.length) out[key] = merged;
  }
  if (model.footerDark) {
    out.footerDark = String(model.footerDark).trim();
  } else if (registry.footerDark) {
    out.footerDark = registry.footerDark;
  }
  return out;
}

module.exports = {
  rulesForOrigin,
  mergeSiteRulesObjects,
};
