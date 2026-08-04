/**
 * LLM STT correction for free-form voice commands and auth fields.
 * On failure / empty / short input → returns the original raw text.
 */

import { naviRequest } from '@/lib/naviApi';
import { isStopPhrase } from '@/services/voice/phrases';

const cache = new Map();
const CACHE_MAX = 40;

function cacheGet(key) {
  return cache.get(key) || null;
}

function cacheSet(key, value) {
  if (cache.size >= CACHE_MAX) {
    const first = cache.keys().next().value;
    cache.delete(first);
  }
  cache.set(key, value);
}

/**
 * @param {string} raw
 * @param {{ context?: object, timeoutMs?: number }} [opts]
 * @returns {Promise<string>}
 */
export async function correctUtterance(raw, { context = null, timeoutMs = 4000 } = {}) {
  const text = String(raw || '').trim();
  if (!text || text.length < 2) return text;
  if (isStopPhrase(text)) return text;

  const cacheKey = `u:${text}`;
  const hit = cacheGet(cacheKey);
  if (hit != null) return hit;

  try {
    const res = await naviRequest('/api/v1/voice/correct', {
      method: 'POST',
      body: {
        mode: 'utterance',
        raw: text,
        locale: 'fr',
        ...(context ? { context } : {}),
      },
      maxRetries: 0,
      timeoutMs,
    });
    const out = String(res?.text || text).trim() || text;
    cacheSet(cacheKey, out);
    return out;
  } catch {
    return text;
  }
}

/**
 * @param {'email'|'password'|'name'} field
 * @param {string} raw
 * @param {{ timeoutMs?: number }} [opts]
 */
export async function correctAuthField(field, raw, { timeoutMs = 4000 } = {}) {
  const text = String(raw || '').trim();
  if (!text) return text;

  const cacheKey = `f:${field}:${text}`;
  const hit = cacheGet(cacheKey);
  if (hit != null) return hit;

  try {
    const res = await naviRequest('/api/v1/voice/correct', {
      method: 'POST',
      body: { mode: 'field', field, raw: text },
      maxRetries: 0,
      timeoutMs,
    });
    const out = String(res?.text || text).trim() || text;
    cacheSet(cacheKey, out);
    return out;
  } catch {
    return text;
  }
}
