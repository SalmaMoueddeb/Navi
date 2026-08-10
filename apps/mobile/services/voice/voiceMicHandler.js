/**
 * Unified mic entry — same errors and messages on floating mic, tab bar, chat dock.
 */

export const VOICE_ERROR_MESSAGES = {
  unavailable:
    "La dictée vocale nécessite l'application installée (pas Expo Go). Installe le build de développement.",
  permission_denied:
    'Navi a besoin du micro et de la reconnaissance vocale. Ouvre Réglages → Navi.',
  permission_speech_only:
    'Navi a besoin du micro ET de la reconnaissance vocale. Ouvre Réglages → Navi.',
  start_failed: "Je n'ai pas réussi à ouvrir le micro. Réessaie.",
  backend_unreachable: 'Impossible de contacter Navi — vérifie ta connexion.',
  not_configured: "Navi n'est pas encore configurée sur cet appareil.",
  empty: "Je n'ai rien entendu — réessaie.",
  cancelled: '',
};

/**
 * @param {string} code
 * @returns {string}
 */
export function messageForVoiceError(code) {
  if (!code) return VOICE_ERROR_MESSAGES.empty;
  return VOICE_ERROR_MESSAGES[code] || VOICE_ERROR_MESSAGES.start_failed;
}

/**
 * @param {object} result
 * @param {string} [result.text]
 * @param {boolean} [result.ok]
 * @param {string} [result.reason] empty | cancelled | unavailable | permission_denied
 * @returns {{ text: string, errorCode: string|null, userMessage: string|null }}
 */
export function interpretVoiceResult(result = {}) {
  const text = String(result.text || '').trim();
  if (text) return { text, errorCode: null, userMessage: null };

  const reason = result.reason || 'empty';
  if (reason === 'cancelled') {
    return { text: '', errorCode: 'cancelled', userMessage: null };
  }
  const errorCode =
    reason === 'unavailable' || reason === 'permission_denied' ? reason : 'empty';
  return {
    text: '',
    errorCode,
    userMessage: messageForVoiceError(errorCode),
  };
}

/**
 * Map startDictation onError codes to user-facing strings.
 * @param {string} code
 * @returns {string}
 */
export function messageForDictationError(code) {
  return messageForVoiceError(code);
}
