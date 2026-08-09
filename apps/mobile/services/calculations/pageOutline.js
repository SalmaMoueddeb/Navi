/**
 * NAVI — sommaire par grands titres (pas le corps de la page).
 */

const MAX_HEADINGS = 7;
const MIN_HEADING_LEN = 3;

const NOISE_RE =
  /^(accueil|home|menu|navigation|rechercher|search|connexion|login|inscription)$/i;

function normalizeKey(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * @param {string[]|null|undefined} headings
 * @param {string} [pageTitle]
 * @returns {string[]}
 */
function cleanHeadings(headings, pageTitle = '') {
  const titleKey = normalizeKey(pageTitle);
  const seen = new Set();
  const out = [];
  const list = Array.isArray(headings) ? headings : [];
  for (const raw of list) {
    const text = String(raw || '').replace(/\s+/g, ' ').trim();
    if (text.length < MIN_HEADING_LEN) continue;
    const key = normalizeKey(text);
    if (seen.has(key)) continue;
    if (titleKey && key === titleKey) continue;
    if (NOISE_RE.test(text)) continue;
    seen.add(key);
    out.push(text.slice(0, 200));
    if (out.length >= MAX_HEADINGS) break;
  }
  return out;
}

/**
 * @param {string[]|null|undefined} headings
 * @param {string} [pageTitle]
 * @returns {string} multi-line outline for dock / TTS
 */
function formatOutline(headings, pageTitle = '') {
  const items = cleanHeadings(headings, pageTitle);
  if (!items.length) {
    const title = String(pageTitle || '').trim();
    if (title) {
      return `Cette page : ${title}`;
    }
    return '';
  }
  const intro = 'Cette page parle de :';
  const bullets = items.map((item) => `• ${item}`);
  return [intro, ...bullets].join('\n');
}

/**
 * Fallback when adapt ran without server outline (clutter samples).
 *
 * @param {Array<{textSample?: string}>} clutterMap
 * @param {string} [pageTitle]
 */
function outlineFromClutter(clutterMap, pageTitle = '') {
  const samples = (Array.isArray(clutterMap) ? clutterMap : [])
    .map((b) => String(b?.textSample || '').replace(/\s+/g, ' ').trim())
    .filter((t) => t.length >= MIN_HEADING_LEN);
  return formatOutline(samples, pageTitle);
}

module.exports = {
  cleanHeadings,
  formatOutline,
  outlineFromClutter,
  MAX_HEADINGS,
};
