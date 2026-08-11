/**
 * Persisted PMR voice preferences (AsyncStorage).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = '@navi/voice_preferences_v1';

const DEFAULTS = {
  voiceEnabled: true,
  narratorEnabled: true,
  verbosity: 'normal', // minimal | normal | detailed
  speechRate: 0.95,
  speechPitch: 1.1,
  autoConversation: true,
  /** unknown | accepted | declined — see voiceConsent.js */
  voiceConsent: 'unknown',
  /**
   * Has Navi told this user how to call it back?
   *
   * The sentence « Dis "Navi" quand tu as besoin » is worth saying once. Said
   * every time the room goes quiet it becomes the thing the user hears most
   * often from an assistant that is supposed to be helping them, and repeating
   * an instruction someone has already followed is its own kind of rudeness.
   * Persisted rather than kept per-session: "the first time" means the first
   * time, not the first time since the last launch.
   */
  wakeHintSpoken: false,
};

let cache = { ...DEFAULTS };
let loaded = false;
const listeners = new Set();

function notify() {
  for (const fn of listeners) {
    try {
      fn({ ...cache });
    } catch {
      // ignore
    }
  }
}

export function getVoicePreferences() {
  return {
    ...cache,
    voiceConsent: ['accepted', 'declined'].includes(cache.voiceConsent)
      ? cache.voiceConsent
      : 'unknown',
  };
}

export function subscribeVoicePreferences(fn) {
  listeners.add(fn);
  fn({ ...cache });
  return () => listeners.delete(fn);
}

export async function loadVoicePreferences() {
  if (loaded) return getVoicePreferences();
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      cache = { ...DEFAULTS, ...parsed };
    }
  } catch (err) {
    console.warn('[voice-prefs] load failed:', err?.message || err);
  }
  loaded = true;
  notify();
  return getVoicePreferences();
}

export async function saveVoicePreferences(partial) {
  cache = { ...cache, ...partial };
  notify();
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(cache));
  } catch (err) {
    console.warn('[voice-prefs] save failed:', err?.message || err);
  }
  return getVoicePreferences();
}

export { DEFAULTS as VOICE_PREF_DEFAULTS };
