/**
 * Voxtral batch STT — record one utterance, upload, get text.
 * Never use for password / secret fields (caller must gate).
 *
 * BATCH, NOT STREAMING. Nothing comes back until the recording is finished and
 * uploaded, so the caller owns telling the user something is happening. This is
 * the accuracy path (contextual biasing on "med.tn", spelled-out emails), not
 * the interactive one — see `NaviVoice._tryVoxtralDictation`.
 *
 * A recording that cannot be interrupted is worse than no recording: the mic
 * stays open past the point the user asked it to stop, and the utterance still
 * gets delivered afterwards. Every call therefore takes a control handle.
 */

import { naviConfig } from '@/lib/naviConfig';
import { supabase } from '@/lib/supabase';
import { getVoiceLangCode } from '@/services/voice/voiceLocale';

const DEFAULT_BIAS = [
  'Navi',
  'Hey Navi',
  'med.tn',
  'mytek.tn',
  'tunisie',
  'ouvrir',
  'chercher',
  'connecter',
  'connexion',
  'inscription',
];

/** Biasing for login/signup dictation (email spelling, oui/non, domains). */
export const AUTH_CONTEXT_BIAS = [
  ...DEFAULT_BIAS,
  'oui',
  'non',
  'ouais',
  'clavier',
  'taper',
  'email',
  'arobase',
  'arrobase',
  'at',
  'point',
  'gmail',
  'hotmail',
  'outlook',
  'yahoo',
  'orange',
  'prénom',
  'prenom',
  'mot de passe',
  'prêt',
  'pret',
];

let Audio = null;
try {
  Audio = require('expo-av').Audio;
} catch {
  Audio = null;
}

const POLL_MS = 100;
/** Quiet window at the top of the recording used to measure the room. */
const CALIBRATION_MS = 400;
/** How far above the room's own noise floor a reading has to sit to be speech. */
const SPEECH_MARGIN_DB = 12;
/** Bounds on the derived threshold, so one freak reading cannot make the
 *  recorder deaf (too high) or permanently triggered (too low). */
const MIN_THRESHOLD_DB = -50;
const MAX_THRESHOLD_DB = -20;

export function isVoxtralRecordingAvailable() {
  return !!Audio;
}

/**
 * Handle for interrupting an in-flight recording.
 *
 * `stop()` keeps what has been said so far and transcribes it; `cancel()` throws
 * the audio away. Both are checked every {@link POLL_MS}, so a tap ends the mic
 * within about a tenth of a second rather than at the hard cap.
 */
export function createVoiceControl() {
  return {
    stopped: false,
    cancelled: false,
    stop() {
      this.stopped = true;
    },
    cancel() {
      this.cancelled = true;
      this.stopped = true;
    },
  };
}

/**
 * Record until the user stops speaking, `control` says so, or `maxMs`.
 *
 * @returns {Promise<string|null>} local URI, or null when there is nothing worth
 *   uploading (cancelled, silent, or the recorder failed).
 */
export async function recordUtterance({
  maxMs = 12000,
  silenceMs = 6000,
  noSpeechMs = 6000,
  control = null,
  onLevel = null,
} = {}) {
  if (!Audio) return null;

  let recording = null;
  try {
    const permission = await Audio.requestPermissionsAsync();
    if (!permission.granted) return null;

    await Audio.setAudioModeAsync({
      allowsRecordingIOS: true,
      playsInSilentModeIOS: true,
      staysActiveInBackground: false,
    });

    recording = new Audio.Recording();
    await recording.prepareToRecordAsync({
      ...Audio.RecordingOptionsPresets.HIGH_QUALITY,
      isMeteringEnabled: true,
    });
    await recording.startAsync();

    const started = Date.now();
    const hardStop = Math.max(2000, Math.min(maxMs, 15000));
    const silence = Math.max(600, silenceMs);
    const noSpeech = Math.max(2000, noSpeechMs);

    let lastLoud = started;
    let heard = false;
    let metered = false;
    // Start pessimistic: until the room has been measured, only a clearly loud
    // reading counts. Calibration then walks this down to the real floor.
    let floor = -60;
    let threshold = MAX_THRESHOLD_DB;

    for (;;) {
      if (control?.cancelled) break;
      const now = Date.now();
      if (control?.stopped) break;
      if (now - started >= hardStop) break;

      await new Promise((r) => setTimeout(r, POLL_MS));

      const status = await recording.getStatusAsync();
      if (!status?.isRecording) break;

      const level =
        typeof status.metering === 'number' && Number.isFinite(status.metering)
          ? status.metering
          : null;

      if (level == null) {
        // No metering on this platform: we are blind to end-of-speech, so fall
        // back to a fixed window rather than holding the mic open to the cap.
        if (!metered && Date.now() - started >= Math.max(noSpeech, silence + 2500)) break;
        continue;
      }

      metered = true;
      const elapsed = Date.now() - started;

      // A fixed -42 dBFS gate misreads both a quiet headset (never trips, so the
      // mic runs the full cap) and a noisy room (always tripped, so it never
      // ends). Measure this room instead.
      if (elapsed < CALIBRATION_MS) {
        floor = Math.min(floor, level);
        threshold = Math.max(
          MIN_THRESHOLD_DB,
          Math.min(MAX_THRESHOLD_DB, floor + SPEECH_MARGIN_DB)
        );
        continue;
      }

      onLevel?.(Math.max(0, Math.min(1, (level - floor) / Math.max(1, -floor))));

      if (level > threshold) {
        heard = true;
        lastLoud = Date.now();
        continue;
      }

      // Trailing silence ends the turn; leading silence gives up early instead
      // of recording a room tone the transcriber will only return empty for.
      if (heard && Date.now() - lastLoud >= silence) break;
      if (!heard && elapsed >= noSpeech) break;
    }

    await recording.stopAndUnloadAsync();
    const uri = recording.getURI();
    await Audio.setAudioModeAsync({ allowsRecordingIOS: false });

    if (control?.cancelled) return null;
    // Nothing above the floor the whole time — skip the upload round trip.
    if (metered && !heard) return null;
    return uri || null;
  } catch (err) {
    console.warn('[voxtral] record failed:', err?.message || err);
    try {
      await recording?.stopAndUnloadAsync?.();
    } catch {
      // ignore
    }
    try {
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false });
    } catch {
      // ignore
    }
    return null;
  }
}

/**
 * Upload recorded audio to POST /api/v1/voice/transcribe.
 *
 * @returns {Promise<{text: string, error: string|null}>} `error` is null on
 *   success (including "recognised nothing"); otherwise one of
 *   `not_configured` | `timeout` | `network` | `http_<status>`, so a caller
 *   can tell a dead backend apart from an empty room.
 */
export async function transcribeUri(uri, { purpose = 'utterance', bias = DEFAULT_BIAS, timeoutMs = 10000 } = {}) {
  if (!uri) return { text: '', error: null };
  if (purpose === 'password' || purpose === 'secret') return { text: '', error: null };
  if (!naviConfig.isConfigured) return { text: '', error: 'not_configured' };

  const form = new FormData();
  const name = uri.split('/').pop() || 'utterance.m4a';
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : 'm4a';
  const mime =
    ext === 'wav'
      ? 'audio/wav'
      : ext === 'mp3'
        ? 'audio/mpeg'
        : ext === 'webm'
          ? 'audio/webm'
          : 'audio/m4a';

  form.append('file', {
    uri,
    name: name.includes('.') ? name : `utterance.${ext}`,
    type: mime,
  });
  // ISO code, not the BCP-47 tag — Voxtral takes 'fr' / 'en'.
  form.append('language', getVoiceLangCode());
  form.append('purpose', purpose);
  form.append('context_bias', JSON.stringify(bias));

  const token = await (async () => {
    try {
      const { data } = await supabase.auth.getSession();
      return data?.session?.access_token || null;
    } catch {
      return null;
    }
  })();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${naviConfig.apiBaseUrl}/api/v1/voice/transcribe`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        // Do NOT set Content-Type — FormData boundary is required.
      },
      body: form,
      signal: controller.signal,
    });
    if (!response.ok) return { text: '', error: `http_${response.status}` };
    const json = await response.json().catch(() => null);
    return { text: String(json?.text || '').trim(), error: null };
  } catch (err) {
    return { text: '', error: err?.name === 'AbortError' ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Record + transcribe.
 *
 * A cancelled turn returns no text even if the upload had already been sent,
 * so a user who stopped the mic never sees their words arrive a second later.
 *
 * @returns {Promise<{text: string, error: string|null}>} see {@link transcribeUri}
 *   for the `error` values. A cancelled or never-started recording reports
 *   `error: null` — cancellation is the caller's own doing, not a failure.
 */
export async function voxtralDictate({
  purpose = 'utterance',
  bias,
  maxMs = 12000,
  silenceMs = 6000,
  noSpeechMs = 6000,
  control = null,
  onLevel = null,
} = {}) {
  if (purpose === 'password' || purpose === 'secret') return { text: '', error: null };
  if (!isVoxtralRecordingAvailable()) return { text: '', error: null };
  const uri = await recordUtterance({ maxMs, silenceMs, noSpeechMs, control, onLevel });
  if (!uri || control?.cancelled) return { text: '', error: null };
  const result = await transcribeUri(uri, {
    purpose,
    bias: bias || DEFAULT_BIAS,
  });
  return control?.cancelled ? { text: '', error: null } : result;
}
