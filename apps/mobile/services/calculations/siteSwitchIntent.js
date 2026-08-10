/**
 * Detect when the user wants to leave the current site for another.
 *
 * Same-site follow-ups (« filtre Tunis », « moins cher ») must NOT match.
 * Cross-site (« va sur boulanger.com ») must — so routing goes through Agent 5.
 *
 * A DOMAIN IS NOT HOW PEOPLE TALK. `extractDomains` below only fires on a
 * token with a TLD in it — nobody says « .com » out loud. « va sur Amazon »,
 * « regarde plutôt sur Fnac », « cherche ça sur Cdiscount » all named a real
 * site and none of them extract a domain, so the turn fell into
 * `continueWithUserInput` and the brand name got typed into whatever field
 * was open on the CURRENT site instead of triggering the switch. `SITE_ALIASES`
 * below is the bare-name half of the same job `resolve_site_alias` already
 * does server-side in Agent 5 — kept here too because this check runs before
 * any request leaves the device, and mirrors the same host list this project
 * already keeps in two other places (`backends/search_urls.py` and
 * `shoppingHeuristics.js::SEARCH_URL_TEMPLATES` — `test_search_url_table_parity.py`
 * keeps those two honest; there is no host here that is not in both).
 */

const { normalizeIdentifier } = require('./textNormalize');

const NAV_VERBS =
  /\b(va\s+sur|aller\s+sur|ouvre|ouvrir|go\s+to|open|navigate\s+to|visiter|visite)\b/i;

const DOMAIN_RE =
  /\b([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)\b/gi;

// Bare brand name (no TLD) -> the host it means. Single-word keys are matched
// word-by-word; a key with no space here that maps to a two-word brand
// (« leroy merlin », « service public ») is matched against two ADJACENT
// words joined together — see `extractAliasHost`.
const SITE_ALIASES = {
  fnac: 'fnac.com',
  boulanger: 'boulanger.com',
  darty: 'darty.com',
  cdiscount: 'cdiscount.com',
  amazon: 'amazon.fr',
  leboncoin: 'leboncoin.fr',
  decathlon: 'decathlon.fr',
  leroymerlin: 'leroymerlin.fr',
  wikipedia: 'fr.wikipedia.org',
  servicepublic: 'service-public.fr',
  mytek: 'mytek.tn',
};

function hostnameOf(urlOrHost) {
  const raw = String(urlOrHost || '').trim();
  if (!raw) return '';
  try {
    const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const host = new URL(withScheme).hostname || '';
    return host.toLowerCase().replace(/^www\./, '');
  } catch {
    return raw.toLowerCase().replace(/^www\./, '').split('/')[0];
  }
}

function extractDomains(text) {
  const found = [];
  const s = String(text || '');
  let m;
  const re = new RegExp(DOMAIN_RE.source, 'gi');
  while ((m = re.exec(s)) !== null) {
    const host = hostnameOf(m[1]);
    // Skip bare TLDs / emails fragments
    if (!host || !host.includes('.')) continue;
    if (host.endsWith('.png') || host.endsWith('.jpg')) continue;
    found.push(host);
  }
  return found;
}

// Words that idiomatically introduce a site by name without a full nav verb —
// « regarde plutôt SUR Fnac », « cherche ça SUR Cdiscount », « CHEZ Darty ».
// Unlike NAV_VERBS this is not itself a nav signal on its own (« filtre sur
// le prix » says "sur" too) — it only counts alongside a word that is ALSO a
// known brand, which none of the ordinary vocabulary in `FIELD_SYNONYMS` or
// the filter phrases collide with.
const SITE_PREPOSITIONS = new Set(['sur', 'chez']);

/**
 * Any bare brand name from `SITE_ALIASES` mentioned in the text, single- or
 * two-word.
 *
 * @returns {{ host: string, precededByPreposition: boolean } | null}
 */
function extractAliasHost(text) {
  const words = normalizeIdentifier(text).split(' ').filter(Boolean);
  for (let i = 0; i < words.length; i += 1) {
    const precededByPreposition = i > 0 && SITE_PREPOSITIONS.has(words[i - 1]);
    if (SITE_ALIASES[words[i]]) {
      return { host: SITE_ALIASES[words[i]], precededByPreposition };
    }
    if (i + 1 < words.length) {
      const pair = words[i] + words[i + 1];
      if (SITE_ALIASES[pair]) {
        return { host: SITE_ALIASES[pair], precededByPreposition };
      }
    }
  }
  return null;
}

/**
 * @param {string} text user utterance
 * @param {{ currentSite?: string|null, currentUrl?: string|null }} ctx
 * @returns {{ switch: boolean, targetHost?: string|null }}
 */
function detectSiteSwitchIntent(text, { currentSite = null, currentUrl = null } = {}) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return { switch: false };

  const current = hostnameOf(currentSite) || hostnameOf(currentUrl);
  const domains = extractDomains(trimmed);
  const hasNavVerb = NAV_VERBS.test(trimmed);

  if (domains.length) {
    // Domain alone can still mean switch if it differs from current (e.g. "boulanger.com")
    // but require either a nav verb OR the utterance is mostly the domain.
    const compact = trimmed
      .replace(/https?:\/\//i, '')
      .replace(/[^a-z0-9]/gi, '')
      .toLowerCase();
    const mostlyDomain =
      domains.length === 1 &&
      compact === domains[0].replace(/\./g, '').toLowerCase();

    if (!hasNavVerb && !mostlyDomain) return { switch: false };

    for (const host of domains) {
      if (!current || host !== current) {
        return { switch: true, targetHost: host };
      }
    }
    return { switch: false, targetHost: domains[0] || null };
  }

  // No TLD in the sentence at all — try the bare-brand-name table. Same
  // trigger shape as the domain path: a nav verb, the utterance being
  // essentially just the brand name, or the brand introduced by « sur »/« chez ».
  const alias = extractAliasHost(trimmed);
  if (!alias) return { switch: false };

  const compactWords = normalizeIdentifier(trimmed).split(' ').filter(Boolean);
  const mostlyAlias = compactWords.length <= 2;
  if (!hasNavVerb && !mostlyAlias && !alias.precededByPreposition) {
    return { switch: false };
  }

  if (!current || alias.host !== current) {
    return { switch: true, targetHost: alias.host };
  }
  return { switch: false, targetHost: alias.host };
}

module.exports = {
  detectSiteSwitchIntent,
  hostnameOf,
  extractDomains,
  extractAliasHost,
  SITE_ALIASES,
};
