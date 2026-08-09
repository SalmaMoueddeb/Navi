/**
 * NAVI — shared voice session flags for the whole startup → app journey.
 *
 * Wake / dictation live in `NaviVoice`; this module only remembers that the
 * user is in a voice conversation so agent questions keep auto-listening even
 * when the turn that asked them did not go through `sendChatMessage`.
 *
 * Pure helpers are also exported via module.exports for `npm run check`.
 */

import { setInteractionMode, isVoiceConversation } from '@/services/naviChatSession';

/** Call whenever the user speaks (wake, mic, auth guide). */
export function markVoicePreferred() {
  setInteractionMode('voice');
}

export function prefersVoice() {
  return isVoiceConversation();
}

/**
 * Route a spoken utterance on pre-auth screens.
 *
 * @returns {'start'|'auth'|'register'|'login'|'skip_games'|'none'}
 */
export function classifyPreAuthIntent(text) {
  const n = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .trim();

  if (!n) return 'none';

  if (/\b(inscri|creer un compte|nouveau compte|register|sign up)\b/.test(n)) {
    return 'register';
  }
  if (/\b(connexion|connecter|login|se connecter|compte)\b/.test(n)) {
    return 'auth';
  }
  if (/\b(passer|skip|plus tard|ignorer)\b/.test(n)) {
    return 'skip_games';
  }
  if (
    /\b(cest parti|commencer|demarrer|go|oui|ouais|ok|daccord)\b/.test(n) ||
    /\bparti\b/.test(n)
  ) {
    return 'start';
  }
  // Unrecognised non-empty text is NOT "start" — e.g. "va sur boulanger"
  // must not dump the user into mini-games.
  return 'none';
}

export function isNegative(raw) {
  const n = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  return /^(non|nan|no|nope|pas ca|incorrect|faux)(\s|$|[.!,])/.test(n);
}
