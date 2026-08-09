/**
 * NAVI — the single way this app talks to its backend.
 *
 * Before this existed, three services each hand-rolled their own fetch: one had
 * retries, one had a timeout, none had authentication, and two pointed at a
 * hardcoded LAN address. Anything that reaches the server now goes through here.
 *
 * WHY IDENTITY IS NOT IN THE BODY. Every request carries the Supabase JWT and
 * the server reads `user_id` from it. A `user_id` field in a request body is a
 * field any client can edit, which on a profile this personal is not a small
 * thing.
 *
 * WHY `expo/fetch` FOR THE STREAM. React Native's built-in fetch resolves only
 * once the whole body has arrived, so `response.body` is not a readable stream
 * and a "streamed" chat would still land in one lump. `expo/fetch` (SDK 52+)
 * implements the real thing. Plain JSON calls stay on the global fetch, which
 * is better trodden.
 *
 * ERRORS CARRY `retryable`. The offline queue needs to tell "the network was
 * down" from "the server will never accept this payload" — retrying a 422
 * forever poisons the queue with an item that can never drain.
 */

import { fetch as expoFetch } from 'expo/fetch';

import { naviConfig } from '@/lib/naviConfig';
import { supabase } from '@/lib/supabase';
import { generateUuidV4 } from '@/services/uuid';

const DEFAULT_MAX_RETRIES = 2;

// A response in this set means the request itself is wrong. Sending it again
// unchanged produces the same answer, so a retry is pure cost.
//
// 405 belongs here for the same reason as 404, and its absence was costing
// three round trips per call: a route that does not accept this verb will not
// start accepting it a second later. It reached the log as a triplet of
// identical `405 Method Not Allowed` lines, which read as three callers rather
// than one caller retried twice.
const PERMANENT_STATUSES = new Set([400, 401, 403, 404, 405, 409, 413, 422]);

export class NaviApiError extends Error {
  constructor(message, { status = null, retryable = true, cause = null } = {}) {
    super(message);
    this.name = 'NaviApiError';
    this.status = status;
    this.retryable = retryable;
    this.cause = cause;
  }
}

/**
 * The bearer token for the signed-in user, or null when nobody is signed in.
 *
 * Returning null rather than throwing is deliberate: the mini-games now run
 * before login, so "no session yet" is an ordinary state on the happy path, not
 * a failure. Callers that need a session check `hasSession()` first.
 */
async function accessToken() {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token || null;
  } catch {
    return null;
  }
}

export async function hasSession() {
  return !!(await accessToken());
}

async function buildHeaders({ idempotencyKey, requireAuth, stream }) {
  const token = await accessToken();
  if (requireAuth && !token) {
    // Not retryable in the queue's sense — but the queue holds unauthenticated
    // items rather than dropping them, so it distinguishes this by name.
    throw new NaviApiError('Not signed in', { status: 401, retryable: false });
  }

  return {
    'Content-Type': 'application/json',
    Accept: stream ? 'text/event-stream' : 'application/json',
    ...(token && { Authorization: `Bearer ${token}` }),
    ...(idempotencyKey && { 'Idempotency-Key': idempotencyKey }),
  };
}

function urlFor(path) {
  if (!naviConfig.isConfigured) {
    throw new NaviApiError('No backend configured', { retryable: true });
  }
  return `${naviConfig.apiBaseUrl}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * FastAPI 422 bodies use `detail: [{loc, msg, type}, ...]`. Passing that object
 * into `new Error(...)` becomes the useless string "[object Object]" in the UI.
 */
function formatServerDetail(detail, fallback) {
  if (detail == null || detail === '') return fallback;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    const parts = detail
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          const loc = Array.isArray(item.loc)
            ? item.loc.filter((p) => p !== 'body').join('.')
            : '';
          const msg = item.msg || item.message || '';
          if (loc && msg) return `${loc}: ${msg}`;
          return msg || loc || '';
        }
        return '';
      })
      .filter(Boolean);
    return parts.length ? parts.join('; ') : fallback;
  }
  if (typeof detail === 'object') {
    if (typeof detail.message === 'string') return detail.message;
    if (typeof detail.error === 'string') return detail.error;
    try {
      return JSON.stringify(detail);
    } catch {
      return fallback;
    }
  }
  return String(detail);
}

function humanReadable(error) {
  if (error instanceof NaviApiError) {
    if (error.status === 401) return 'Ta session a expiré. Reconnecte-toi.';
    if (error.status && error.status >= 500) return 'Le service est momentanément indisponible.';

    // NO STATUS MEANS THE REQUEST NEVER REACHED A SERVER.
    //
    // `naviStream` and `naviRequest` wrap transport failures as a NaviApiError
    // carrying the platform's own text, and this function used to hand that
    // straight to the user — so a phone on the wrong network was told
    // "fetch failed: java.net.NoRouteToHostException: Host unreachable", in a
    // chat bubble, in English, to someone using an accessibility assistant.
    // That is not a message, it is a stack trace with a speak-aloud button.
    //
    // A message with no status is never a message a user can act on, so the
    // only safe rule is: if the server did not answer, say so in French.
    if (!error.status) {
      if (error.message === 'Timeout') {
        return "Le serveur met trop de temps à répondre. Voulez-vous réessayer ?";
      }
      return "Je n'arrive pas à joindre le serveur. Vérifiez votre connexion, puis réessayez.";
    }

    // A 4xx carries a message the backend wrote deliberately, for a person.
    return error.message;
  }
  return "Je n'arrive pas à me connecter pour l'instant. Vérifiez votre connexion.";
}

/**
 * One JSON request, with timeout and bounded retry.
 *
 * The retry shape is the one already proven in this codebase (exponential-ish
 * backoff, no retry on a 4xx); it lives here now instead of in three copies.
 */
export async function naviRequest(
  path,
  {
    method = 'POST',
    body = null,
    idempotencyKey = null,
    timeoutMs = naviConfig.requestTimeoutMs,
    maxRetries = DEFAULT_MAX_RETRIES,
    requireAuth = true,
    signal = null,
  } = {}
) {
  const url = urlFor(path);
  const headers = await buildHeaders({ idempotencyKey, requireAuth, stream: false });
  let lastError = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    // Let a caller-supplied signal cancel us too, without losing the timeout.
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener?.('abort', onExternalAbort);

    try {
      const response = await fetch(url, {
        method,
        headers,
        ...(body != null && { body: JSON.stringify(body) }),
        signal: controller.signal,
      });

      if (response.ok) {
        if (response.status === 204) return null;
        return await response.json().catch(() => null);
      }

      const detail = await response.json().catch(() => ({}));
      const message = formatServerDetail(
        detail?.detail ?? detail?.error ?? detail?.message,
        `Serveur ${response.status}`
      );
      const permanent = PERMANENT_STATUSES.has(response.status);
      lastError = new NaviApiError(message, { status: response.status, retryable: !permanent });
      if (permanent) throw lastError;
    } catch (e) {
      if (e instanceof NaviApiError && !e.retryable) throw e;
      if (signal?.aborted) {
        throw new NaviApiError('Annulé', { retryable: false, cause: e });
      }
      lastError =
        e instanceof NaviApiError
          ? e
          : new NaviApiError(e.name === 'AbortError' ? 'Timeout' : e.message, {
              retryable: true,
              cause: e,
            });
    } finally {
      clearTimeout(timeoutId);
      signal?.removeEventListener?.('abort', onExternalAbort);
    }

    if (attempt < maxRetries) {
      await new Promise((r) => setTimeout(r, (attempt + 1) * 1000));
    }
  }

  throw lastError || new NaviApiError('Le service est indisponible', { retryable: true });
}

/**
 * Parse a server-sent-events buffer into whole events.
 *
 * Returns the events it could complete plus whatever tail is still partial, so
 * the caller can carry it into the next chunk. A chunk boundary lands in the
 * middle of a JSON payload often enough that ignoring this shows up as
 * intermittent parse failures under a weak signal — the exact condition where
 * the app most needs to keep working.
 */
export function parseSseBuffer(buffer) {
  const events = [];
  let rest = buffer;

  let separator = rest.indexOf('\n\n');
  while (separator !== -1) {
    const raw = rest.slice(0, separator);
    rest = rest.slice(separator + 2);

    let name = 'message';
    const dataLines = [];
    raw.split('\n').forEach((line) => {
      if (line.startsWith('event:')) name = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    });

    if (dataLines.length) {
      const payload = dataLines.join('\n');
      let data = payload;
      try {
        data = JSON.parse(payload);
      } catch {
        // A non-JSON data line is legal SSE; hand it over as text.
      }
      events.push({ event: name, data });
    }

    separator = rest.indexOf('\n\n');
  }

  return { events, rest };
}

/**
 * Stream a chat turn.
 *
 * `onEvent` is called for every server event as it arrives. Nothing is
 * buffered until the end — the point of this route is that the first token
 * reaches the screen while the rest is still being generated.
 */
export async function naviStream(
  path,
  { body = null, onEvent, timeoutMs = naviConfig.chatTimeoutMs, signal = null } = {}
) {
  const url = urlFor(path);
  const headers = await buildHeaders({ requireAuth: true, stream: true });

  const controller = new AbortController();
  // Guards against a server that accepts the connection and then goes quiet.
  // Reset on every chunk, so a long but healthy answer is never cut off.
  let idleTimer = null;
  const resetIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => controller.abort(), timeoutMs);
  };
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener?.('abort', onExternalAbort);
  resetIdleTimer();

  try {
    const response = await expoFetch(url, {
      method: 'POST',
      headers,
      ...(body != null && { body: JSON.stringify(body) }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new NaviApiError(detail || `Serveur ${response.status}`, {
        status: response.status,
        retryable: !PERMANENT_STATUSES.has(response.status),
      });
    }

    const reader = response.body?.getReader?.();
    if (!reader) {
      // No streaming available: fall back to reading it whole rather than
      // failing. A slow reply beats no reply.
      const text = await response.text();
      parseSseBuffer(`${text}\n\n`).events.forEach((e) => onEvent?.(e));
      return;
    }

    const decoder = new TextDecoder();
    let buffer = '';

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      resetIdleTimer();

      buffer += decoder.decode(value, { stream: true });
      const { events, rest } = parseSseBuffer(buffer);
      buffer = rest;
      events.forEach((e) => onEvent?.(e));
    }

    // Flush a final event that arrived without its trailing blank line.
    if (buffer.trim()) {
      parseSseBuffer(`${buffer}\n\n`).events.forEach((e) => onEvent?.(e));
    }
  } catch (e) {
    if (e instanceof NaviApiError) throw e;
    if (signal?.aborted) throw new NaviApiError('Annulé', { retryable: false, cause: e });
    throw new NaviApiError(e.name === 'AbortError' ? 'Timeout' : e.message, {
      retryable: true,
      cause: e,
    });
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
    signal?.removeEventListener?.('abort', onExternalAbort);
  }
}

export { generateUuidV4 as newIdempotencyKey, humanReadable };
