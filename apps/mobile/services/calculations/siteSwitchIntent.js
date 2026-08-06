/**
 * Detect when the user wants to leave the current site for another.
 *
 * Same-site follow-ups (« filtre Tunis », « moins cher ») must NOT match.
 * Cross-site (« va sur boulanger.com ») must — so routing goes through Agent 5.
 */

const NAV_VERBS =
  /\b(va\s+sur|aller\s+sur|ouvre|ouvrir|go\s+to|open|navigate\s+to|visiter|visite)\b/i;

const DOMAIN_RE =
  /\b([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)\b/gi;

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
  if (!domains.length) return { switch: false };

  const hasNavVerb = NAV_VERBS.test(trimmed);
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

module.exports = {
  detectSiteSwitchIntent,
  hostnameOf,
  extractDomains,
};
