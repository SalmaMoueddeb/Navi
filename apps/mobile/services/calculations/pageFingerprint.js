/**
 * NAVI — page fingerprint for the browser agent's no-progress detector.
 *
 * URL + refs alone made every same-page form fill look stuck: typing into
 * med.tn's search fields never changes the set of refs, so three legitimate
 * steps hit NO_PROGRESS_LIMIT and aborted at 3/12.
 *
 * Non-sensitive state already on the snapshot (`filled`, `valueLength`,
 * select `selectedIndex` when present) is folded in. Typed text is never
 * included — only whether / how much a control changed.
 */

/**
 * @param {object|null|undefined} snapshot
 * @returns {string}
 */
function pageFingerprint(snapshot) {
  if (!snapshot) return '';
  const parts = (snapshot.elements || []).map((el) => {
    const ref = el.ref == null ? '' : String(el.ref);
    const filled = el.filled ? '1' : '0';
    const len = typeof el.valueLength === 'number' ? el.valueLength : 0;
    const sel =
      typeof el.selectedIndex === 'number' && el.selectedIndex >= 0
        ? `s${el.selectedIndex}`
        : '';
    return `${ref}:${filled}:${len}${sel ? `:${sel}` : ''}`;
  });
  return `${snapshot.url || ''}|${parts.join(',')}`;
}

/** Short, log-safe digest of a fingerprint (not cryptographic). */
function fingerprintShort(fp) {
  if (!fp) return '';
  let h = 0;
  for (let i = 0; i < fp.length; i += 1) {
    h = (h * 31 + fp.charCodeAt(i)) >>> 0;
  }
  return h.toString(16);
}

module.exports = {
  pageFingerprint,
  fingerprintShort,
};
