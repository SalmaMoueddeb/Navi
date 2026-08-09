/**
 * Merge model `siteRules` with per-origin registry fallbacks.
 */

const { mergeSiteRulesObjects, rulesForOrigin } = require('./siteRulesRegistry');

/** @param {string} url */
function pathnameOf(url) {
  const text = String(url || '').trim();
  if (!text) return '/';
  try {
    const withProto = /^[a-z]+:\/\//i.test(text) ? text : `https://${text}`;
    const u = new URL(withProto);
    return u.pathname || '/';
  } catch {
    const slash = text.indexOf('/');
    return slash >= 0 ? text.slice(slash) : '/';
  }
}

/**
 * @param {object} adaptation merged adaptation object
 * @param {string} url page URL
 * @param {boolean} [localOnly] skip model siteRules when true
 */
function applySiteRules(adaptation, url, localOnly = false) {
  const base = adaptation && typeof adaptation === 'object' ? adaptation : {};
  const origin = String(url || '')
    .replace(/^[a-z]+:\/\//i, '')
    .split('/')[0]
    .toLowerCase();
  const pathname = pathnameOf(url);
  const registry = rulesForOrigin(origin, pathname);
  const modelRules =
    !localOnly && base.siteRules && typeof base.siteRules === 'object'
      ? base.siteRules
      : {};
  const siteRules = mergeSiteRulesObjects(registry, modelRules);
  const hasRules = Object.keys(siteRules).some((k) => {
    const v = siteRules[k];
    if (Array.isArray(v)) return v.length > 0;
    return !!v;
  });
  return {
    ...base,
    siteRules: hasRules ? siteRules : base.siteRules || siteRules,
  };
}

/**
 * Union carousel track selectors for inject payload.
 * @param {string[]} defaults
 * @param {object} siteRules
 */
function mergeCarouselTracks(defaults, siteRules = {}) {
  const extra = Array.isArray(siteRules.carouselTracks) ? siteRules.carouselTracks : [];
  const seen = new Set();
  const out = [];
  for (const sel of [...(defaults || []), ...extra]) {
    const text = String(sel || '').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
    if (out.length >= 24) break;
  }
  return out;
}

/** Extract slide hint tokens from full selectors like `.foo-slide`. */
function slideHintsFromSelectors(selectors = [], baseHints = []) {
  const hints = new Set(baseHints || []);
  for (const sel of selectors) {
    const text = String(sel || '').toLowerCase();
    const m = text.match(/class\*?=["']([^"']+)["']/);
    if (m && m[1]) hints.add(m[1]);
    const parts = text.split(/[^a-z0-9_-]+/i);
    for (const p of parts) {
      if (p.length >= 4 && /slide|item|tile|visual|banner|panel|cell/.test(p)) {
        hints.add(p);
      }
    }
  }
  return [...hints];
}

module.exports = {
  pathnameOf,
  applySiteRules,
  mergeCarouselTracks,
  slideHintsFromSelectors,
};
