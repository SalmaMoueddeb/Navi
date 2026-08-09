/**
 * Is this HTTP failure about the main document the agent is on?
 *
 * Sub-resource 503s (analytics, sibling pages, CDNs) must not mark a working
 * page dead. Same-site host matching follows agentGuards.isSameSite (www /
 * subdomain), then pathnames must match.
 */

function hostOf(url) {
  try {
    const raw = String(url || '').trim();
    if (!raw) return '';
    const parsed = new URL(raw.includes('://') ? raw : `https://${raw}`);
    return parsed.hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

function pathOf(url) {
  try {
    const raw = String(url || '').trim();
    const parsed = new URL(raw.includes('://') ? raw : `https://${raw}`);
    return parsed.pathname.replace(/\/$/, '') || '/';
  } catch {
    return '';
  }
}

function sameSiteHost(a, b) {
  if (!a || !b) return false;
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

/**
 * @param {string|null|undefined} errorUrl
 * @param {string|null|undefined} mainUrl
 * @returns {boolean}
 */
function isMainDocumentHttpFailure(errorUrl, mainUrl) {
  if (!errorUrl || !mainUrl) return false;
  const eh = hostOf(errorUrl);
  const mh = hostOf(mainUrl);
  if (!sameSiteHost(eh, mh)) return false;
  return pathOf(errorUrl) === pathOf(mainUrl);
}

module.exports = {
  isMainDocumentHttpFailure,
};
