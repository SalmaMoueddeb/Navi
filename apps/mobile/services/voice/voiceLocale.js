/**
 * NAVI — what language the voice speaks and listens in.
 *
 * WHY A MODULE AND NOT A HOOK. The UI language lives in React state, on
 * `tokens.language`. The voice does not: `NaviVoice` is a module-scope
 * singleton that outlives every screen, and the speech engines
 * (`rnVoiceEngine`, `whisperEngine`, `voxtralTranscribe`) are plain modules with
 * no component around them. They cannot read a hook. So the language is pushed
 * here once, when it changes, and read from here by everything that needs it.
 *
 * WHAT WENT WRONG WITHOUT IT. `fr-FR` was written into six separate files —
 * the TTS config, the recogniser locale, the RN Voice engine, Whisper, Voxtral
 * and the on-device availability probe. Switching the interface to English left
 * every one of them speaking and listening in French, which is worse than not
 * offering English at all: an English speaker got an English screen, a French
 * voice reading it aloud, and a recogniser that could not understand a word they
 * said back.
 *
 * TWO SHAPES, BOTH NEEDED. Speech APIs want a BCP-47 tag (`fr-FR`) and the
 * transcription services want a bare ISO code (`fr`). Deriving one from the
 * other at each call site is how they drift apart.
 *
 * THE DEFAULT IS FRENCH because the product is French-first and every string
 * falls back to French — a voice that defaulted to English on a user whose
 * interface is French would be a louder mistake than the reverse.
 */

const LOCALES = {
  fr: { tag: 'fr-FR', code: 'fr' },
  en: { tag: 'en-US', code: 'en' },
};

const DEFAULT_LANGUAGE = 'fr';

let current = DEFAULT_LANGUAGE;
const listeners = new Set();

/** Normalise anything — 'en-GB', 'EN', undefined — onto a supported language. */
function normalize(language) {
  const raw = String(language || '').trim().toLowerCase().slice(0, 2);
  return LOCALES[raw] ? raw : DEFAULT_LANGUAGE;
}

/**
 * Point the voice at a language. Called when the preference changes.
 *
 * @returns {boolean} whether it actually changed — the caller can skip
 *   restarting engines that are already in the right language.
 */
export function setVoiceLanguage(language) {
  const next = normalize(language);
  if (next === current) return false;
  current = next;
  listeners.forEach((fn) => {
    try {
      fn(current);
    } catch {
      // One bad subscriber must not stop the others being told.
    }
  });
  return true;
}

/** `'fr'` | `'en'` — the app-level language the voice is following. */
export function getVoiceLanguage() {
  return current;
}

/** BCP-47, for `expo-speech` and the speech recognisers: `fr-FR` / `en-US`. */
export function getVoiceLocale() {
  return LOCALES[current].tag;
}

/** ISO 639-1, for Whisper and Voxtral, which take `fr` / `en`. */
export function getVoiceLangCode() {
  return LOCALES[current].code;
}

/** Told when the voice language changes, so a live engine can be restarted. */
export function subscribeVoiceLanguage(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Tests only. */
export function resetVoiceLanguage() {
  current = DEFAULT_LANGUAGE;
  listeners.clear();
}

export { LOCALES, DEFAULT_LANGUAGE };
