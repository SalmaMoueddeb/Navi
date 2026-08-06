/**
 * NAVI — ask the backend to read an image or PDF (Pixtral / vision).
 */

import { naviRequest } from '@/lib/naviApi';

/** True when the document has something the user can actually read. */
export function hasScanContent(doc) {
  if (!doc || typeof doc !== 'object') return false;
  if (String(doc.title || '').trim()) return true;
  if (String(doc.summary || '').trim()) return true;
  if (String(doc.simplified || '').trim()) return true;
  if (Array.isArray(doc.key_facts) && doc.key_facts.some((f) => f && (f.label || f.value))) {
    return true;
  }
  if (Array.isArray(doc.blocks) && doc.blocks.some((b) => b && String(b.text || '').trim())) {
    return true;
  }
  return false;
}

/**
 * @param {{ imageBase64?: string, pdfBase64?: string, pageFrom?: number, pageTo?: number }} opts
 */
export async function readScanDocument(opts = {}) {
  const body = {};
  if (opts.imageBase64) body.image_base64 = opts.imageBase64;
  if (opts.pdfBase64) body.pdf_base64 = opts.pdfBase64;
  if (opts.pageFrom != null) body.page_from = opts.pageFrom;
  if (opts.pageTo != null) body.page_to = opts.pageTo;

  const result = await naviRequest('/api/v1/scan/read', {
    method: 'POST',
    body,
    timeoutMs: 90000,
  });

  if (!result || typeof result !== 'object') {
    return {
      title: '',
      blocks: [],
      summary: 'Lecture impossible — reprends la photo ou réessaie.',
      simplified: '',
      key_facts: [],
      language: 'fr',
      readable: false,
      pages_read: [],
    };
  }

  const normalized = {
    title: String(result.title || ''),
    blocks: Array.isArray(result.blocks) ? result.blocks : [],
    summary: String(result.summary || ''),
    simplified: String(result.simplified || ''),
    key_facts: Array.isArray(result.key_facts) ? result.key_facts : [],
    language: String(result.language || 'fr'),
    pages_read: Array.isArray(result.pages_read) ? result.pages_read : [],
  };

  const flagged =
    result.readable === true ||
    result.readable === 'true' ||
    result.readable === 1;
  const readable = flagged && hasScanContent(normalized);

  return {
    ...normalized,
    summary:
      normalized.summary ||
      (readable
        ? ''
        : 'Document illisible — photo floue ou page vide. Reprends la photo.'),
    readable,
  };
}
