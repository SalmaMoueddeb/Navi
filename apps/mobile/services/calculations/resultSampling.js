/**
 * NAVI — which links on a results page are actually results.
 *
 * THE SCREENSHOT THIS EXISTS FOR. « Ouvre Wikipedia et cherche "Rome wars" »
 * ran correctly, and the chat reported:
 *
 *     J'ai trouvé « Wikipedia:Verifiability » et « Wikipedia:No original
 *     research ».
 *
 * Both are editorial policy pages linked from the search page's own notice
 * banner. The real answers — Ancient Rome, Roman Kingdom, Roman Republic — were
 * third, fourth and fifth in the list. The agent had done its job; the sampler
 * handed the conversation the site's furniture instead of its content.
 *
 * WHY IT WAS WRONG. The old rule was "the first 8 links with a label of 12+
 * characters that are in the viewport". Every part of that is a proxy for
 * "interesting" and none of it is about the user's question, so any site whose
 * chrome is wordy — a wiki notice, a cookie banner, a footer of legal links —
 * outranks its own results.
 *
 * WHAT REPLACES IT. Reject what is structurally not a result, then rank what is
 * left by overlap with the words the user actually searched for. Ranking rather
 * than filtering alone is deliberate: filters need a list of every kind of junk
 * in the world, and one will always be missing. Relevance needs only the query,
 * which we already have.
 *
 * NO NETWORK, NO MODEL, PURE. This runs on every snapshot.
 */

/**
 * Wiki-style namespaces. `Wikipedia:`, `Help:`, `Talk:` and friends are pages
 * ABOUT the encyclopedia, never answers from it — and MediaWiki links them from
 * search results, which is exactly where we look.
 */
const NAMESPACE_RE =
  /^(wikipedia|wikipédia|help|aide|talk|discussion|special|spécial|portal|portail|category|catégorie|template|modèle|file|fichier|user|utilisateur|module|mediawiki|draft|wikt|wikidata):/i;

/**
 * Site furniture, in French and English. Short list on purpose: it catches the
 * things that appear on nearly every page, and the relevance score handles the
 * long tail.
 */
const CHROME_RE = new RegExp(
  [
    'privacy policy', 'terms of (use|service)', 'cookie', 'disclaimer',
    'contact us', 'about us', 'log ?in', 'sign ?in', 'sign ?up',
    'create account', 'my account', 'shopping cart', 'skip to',
    'accessibility statement', 'site ?map', 'code of conduct',
    'mobile view', 'desktop view', 'edit this page', 'view history',
    'download as pdf', 'printable version', 'permanent link', 'cite this',
    'what links here', 'related changes', 'upload file', 'special pages',
    'mentions l[ée]gales', "conditions d'utilisation", 'politique de confidentialit[ée]',
    'plan du site', 'nous contacter', 'se connecter', 'cr[ée]er un compte',
    'mon compte', 'panier', 'accepter les cookies', 'tout accepter',
    'g[ée]rer les cookies', 'donn[ée]es personnelles', 'accessibilit[ée]',
    'faire un don', 'donate', 'newsletter',
  ].join('|'),
  'i'
);

/** A label this short is an icon or a chevron, not a result. */
const MIN_LABEL_CHARS = 6;
/** A label this long is a paragraph that happens to be wrapped in a link. */
const MAX_LABEL_CHARS = 140;

/** Words too common to say anything about relevance. */
const STOP_WORDS = new Set([
  'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'et', 'ou', 'a', 'à',
  'pour', 'sur', 'dans', 'en', 'au', 'aux', 'ce', 'cette', 'que', 'qui',
  'the', 'a', 'an', 'of', 'and', 'or', 'for', 'on', 'in', 'to', 'with',
]);

function words(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1 && !STOP_WORDS.has(word));
}

/**
 * Is this link structurally incapable of being a result?
 *
 * Only STRUCTURAL rejections belong here — things that are never an answer on
 * any site. Anything that is merely unlikely should lose on score instead, so
 * that a page whose results genuinely look like this is not left empty.
 */
function isChrome(label, href) {
  const text = String(label || '').trim();
  if (text.length < MIN_LABEL_CHARS || text.length > MAX_LABEL_CHARS) return true;
  if (NAMESPACE_RE.test(text)) return true;
  if (CHROME_RE.test(text)) return true;

  // Links that go nowhere, or back into the machinery.
  const target = String(href || '');
  if (/^(#|javascript:|mailto:|tel:)/i.test(target)) return true;
  if (NAMESPACE_RE.test(target.split('/').pop() || '')) return true;
  if (/[?&]action=(edit|history)|[?&]returnto=|\/login|\/signin|\/register/i.test(target)) {
    return true;
  }

  // "Read more", "En savoir plus", "Voir tout" — real links, but they name a
  // gesture rather than a thing, so they can never be reported as a finding.
  if (/^(en savoir plus|voir (tout|plus)|read more|learn more|show more|suite)$/i.test(text)) {
    return true;
  }

  return false;
}

/**
 * How well this label answers the query.
 *
 * Overlap of query words, plus a small bonus for a label that starts with one:
 * on a search page the best result usually leads with the term. Deliberately
 * crude — it only has to sort a list of at most a few dozen strings.
 */
function relevance(label, queryWords) {
  if (queryWords.length === 0) return 0;
  const labelWords = words(label);
  if (labelWords.length === 0) return 0;

  const hits = queryWords.filter((word) =>
    labelWords.some((candidate) => candidate === word || candidate.startsWith(word))
  ).length;
  if (hits === 0) return 0;

  let score = hits / queryWords.length;
  if (labelWords[0] && queryWords.includes(labelWords[0])) score += 0.25;
  return score;
}

/**
 * The results on this page, best first.
 *
 * @param {Array<object>} elements snapshot elements
 * @param {{query?: string, limit?: number}} [options]
 * @returns {Array<{title: string, href: string}>}
 */
function rankResults(elements, { query = '', limit = 8 } = {}) {
  const list = Array.isArray(elements) ? elements : [];
  const queryWords = words(query);

  const seen = new Set();
  const candidates = [];

  for (const element of list) {
    if (!element || element.tag !== 'a') continue;
    const title = String(element.label || '').trim();
    const href = String(element.href || '');
    if (!title || isChrome(title, href)) continue;

    // Same text twice is one result — nav duplicates of a headline are common.
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    candidates.push({
      title: title.slice(0, 120),
      href: href.slice(0, 300),
      score: relevance(title, queryWords),
      // Page order, as the tie-break. Sites put their best result first, and
      // when nothing matches the query that is the only signal left.
      order: candidates.length,
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.order - b.order);

  // WHEN THE QUERY MATCHES NOTHING, KEEP PAGE ORDER rather than returning
  // nothing: the sampler's job is to describe what is on screen, and a page
  // whose results simply do not repeat the query term (a product grid, a list
  // of dates) still has results on it.
  return candidates.slice(0, limit).map(({ title, href }) => ({ title, href }));
}

/**
 * The same thing as bare strings, for `page_context.result_sample`, whose
 * consumers (Agent 5's prompt, `productsFromResultSample`) expect labels.
 */
function sampleLabels(elements, options) {
  return rankResults(elements, options).map((result) => result.title);
}

module.exports = {
  rankResults,
  sampleLabels,
  isChrome,
  relevance,
  MIN_LABEL_CHARS,
  MAX_LABEL_CHARS,
};
