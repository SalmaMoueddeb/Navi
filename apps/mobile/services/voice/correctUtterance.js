/**
 * LLM STT correction for free-form voice commands and auth fields.
 * On failure / empty / short input → returns the original raw text.
 */

import { naviRequest } from '@/lib/naviApi';
import { classifyUtterance } from '@/services/voice/phrases';
import { getVoiceLangCode } from '@/services/voice/voiceLocale';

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
  if (!text || text.length < 2) return { text, corrected: false, reason: 'too_short' };

  // A stop phrase is already exactly what it needs to be, and sending it to a
  // model risks having it rewritten into something that no longer stops.
  if (classifyUtterance(text).kind !== 'command') {
    return { text, corrected: false, reason: 'control_phrase' };
  }

  const cacheKey = `u:${text}`;
  const hit = cacheGet(cacheKey);
  if (hit != null) return { text: hit, corrected: true, reason: 'cache' };

  try {
    const res = await naviRequest('/api/v1/voice/correct', {
      method: 'POST',
      body: {
        mode: 'utterance',
        raw: text,
        locale: getVoiceLangCode(),
        ...(context ? { context } : {}),
      },
      maxRetries: 0,
      timeoutMs,
    });
    const out = String(res?.text || text).trim() || text;
    cacheSet(cacheKey, out);
    return { text: out, corrected: true, reason: 'model' };
  } catch (error) {
    // THE SILENT FALLBACK THIS REPLACES. It returned the raw transcript and
    // said nothing, so a 4s timeout on a weak connection dispatched whatever
    // the recogniser happened to hear — « ouvre bourlanger » — as a command the
    // user never gave, with no way to tell that correction had not run.
    //
    // The text is still returned, because a raw transcript is better than
    // nothing. `corrected: false` is what lets the caller show it as editable
    // rather than acting on it.
    return {
      text,
      corrected: false,
      reason: String(error?.message || '').includes('Timeout') ? 'timeout' : 'unavailable',
    };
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
