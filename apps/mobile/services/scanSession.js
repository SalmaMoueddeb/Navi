/**
 * NAVI — in-memory scan session.
 *
 * The document lives for as long as the scanner screen is open. Closing the
 * screen clears it — that is what "no persistence" means, and it is testable:
 * leave and come back, the session is empty.
 */

let _doc = null;

/**
 * @typedef {object} ScanDocument
 * @property {string} [title]
 * @property {Array<{kind: string, text: string}>} blocks
 * @property {string} summary
 * @property {string} simplified
 * @property {Array<{label: string, value: string}>} key_facts
 * @property {string} language
 * @property {boolean} readable
 * @property {number[]} pages_read
 * @property {string} [imageUri]
 * @property {'image'|'pdf'} source
 * @property {number} [nextPageFrom] for "read more" on PDFs
 */

/** @returns {ScanDocument|null} */
export function getScanDocument() {
  return _doc;
}

/** @param {ScanDocument|null} doc */
export function setScanDocument(doc) {
  _doc = doc && typeof doc === 'object' ? doc : null;
  return _doc;
}

export function clearScanSession() {
  _doc = null;
}

export function hasScanDocument() {
  return !!_doc;
}
