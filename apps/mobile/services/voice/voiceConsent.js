/**
 * Global voice-consent preference and prompts.
 *
 * States:
 *   unknown  — ask before interacting
 *   accepted — wake/mic may start voice immediately
 *   declined — stay quiet; next wake/mic asks again
 */

const CONSENT_UNKNOWN = 'unknown';
const CONSENT_ACCEPTED = 'accepted';
const CONSENT_DECLINED = 'declined';

const CONSENT_PROMPT =
  "Voulez-vous utiliser l'interaction vocale ? Dites oui ou non.";

const CONSENT_RETRY_PROMPT = 'Souhaitez-vous utiliser la voix ? Dites oui ou non.';

const CONSENT_DECLINED_MESSAGE =
  "D'accord. Dites « Navi » ou appuyez sur le micro quand vous voulez réessayer.";

function normalizeConsent(value) {
  if (value === CONSENT_ACCEPTED || value === CONSENT_DECLINED) return value;
  return CONSENT_UNKNOWN;
}

function needsConsentPrompt(consent) {
  return normalizeConsent(consent) !== CONSENT_ACCEPTED;
}

function isAffirmativeConsent(raw) {
  const normalized = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  return /^(oui|ouais|ok|d'accord|c'est ca|exact|exactement|voila|yes|yep|yeah)(\s|$|[.!,])/.test(
    normalized
  );
}

function isNegativeConsent(raw) {
  const normalized = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  return /^(non|nan|no|nope|pas ca|incorrect|faux)(\s|$|[.!,])/.test(normalized);
}

module.exports = {
  CONSENT_UNKNOWN,
  CONSENT_ACCEPTED,
  CONSENT_DECLINED,
  CONSENT_PROMPT,
  CONSENT_RETRY_PROMPT,
  CONSENT_DECLINED_MESSAGE,
  normalizeConsent,
  needsConsentPrompt,
  isAffirmativeConsent,
  isNegativeConsent,
};
