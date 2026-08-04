/**
 * Voxtral batch STT — record one utterance, upload, get text.
 * Never use for password / secret fields (caller must gate).
 */

import { naviConfig } from '@/lib/naviConfig';
import { supabase } from '@/lib/supabase';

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

let Audio = null;
try {
  Audio = require('expo-av').Audio;
} catch {
  Audio = null;
}

export function isVoxtralRecordingAvailable() {
  return !!Audio;
}

/**
 * Record until silence / maxMs, return local URI or null.
 */
export async function recordUtterance({
  maxMs = 12000,
  silenceMs = 1800,
  onPartial = null,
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
    let lastMeter = started;
    let heard = false;
    const hardStop = Math.min(maxMs, 12000);

    while (Date.now() - started < hardStop) {
      await new Promise((r) => setTimeout(r, 200));
      const status = await recording.getStatusAsync();
      if (!status?.isRecording) break;
      const level = typeof status.metering === 'number' ? status.metering : null;
      if (level != null) {
        if (level > -42) {
          heard = true;
          lastMeter = Date.now();
          onPartial?.('(écoute…)');
        } else if (heard && Date.now() - lastMeter >= silenceMs) {
          break;
        }
      } else if (Date.now() - started >= Math.max(silenceMs + 800, 3200)) {
        // No metering on this platform — fixed short window then stop.
        break;
      }
    }

    await recording.stopAndUnloadAsync();
    const uri = recording.getURI();
    await Audio.setAudioModeAsync({ allowsRecordingIOS: false });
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
 * @returns {Promise<string>} transcript or ''
 */
export async function transcribeUri(uri, { purpose = 'utterance', bias = DEFAULT_BIAS, timeoutMs = 10000 } = {}) {
  if (!uri) return '';
  if (purpose === 'password' || purpose === 'secret') return '';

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
  form.append('language', 'fr');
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
    if (!response.ok) return '';
    const json = await response.json().catch(() => null);
    return String(json?.text || '').trim();
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Record + transcribe. Returns '' on any failure (caller falls back to OS STT).
 */
export async function voxtralDictate({
  purpose = 'utterance',
  maxMs = 12000,
  silenceMs = 1800,
  onPartial = null,
} = {}) {
  if (purpose === 'password' || purpose === 'secret') return '';
  if (!isVoxtralRecordingAvailable()) return '';
  const uri = await recordUtterance({ maxMs, silenceMs, onPartial });
  if (!uri) return '';
  return transcribeUri(uri, { purpose });
}
