/**
 * STT via @react-native-voice/voice (aka react-native-voice).
 *
 * Continuous wake = start → on end/error restart.
 * Dictation = one utterance; silence is armed only AFTER first speech so we
 * do not settle empty while the user is still thinking.
 */

import { NativeModules, PermissionsAndroid, Platform } from 'react-native';

import {
  commandFromWakeTranscript,
  looksUnfinished,
  shouldTriggerWake,
} from './phrases';
import { getVoiceLocale } from '@/services/voice/voiceLocale';

// Follows the app language — see voiceLocale.js. A recogniser pinned to
// French cannot understand an English speaker reading an English screen.
const LANG = () => getVoiceLocale();
/** Max length of one utterance after speech has started. */
const DICTATION_TIMEOUT_MS = 18000;
/** Trailing silence after the user has spoken (mid-sentence pauses). */
const SILENCE_MS = 6000;
/** Extra time granted once when the transcript ends mid-clause. */
const GRACE_MS = 1500;
/** If nothing is heard at all, settle empty (does not arm at t=0 as "speech ended"). */
const NO_SPEECH_TIMEOUT_MS = 10000;
const WAKE_RESTART_MS = Platform.OS === 'android' ? 800 : 500;

let Voice = null;
try {
  if (NativeModules.Voice) {
    Voice = require('@react-native-voice/voice').default;
  }
} catch {
  Voice = null;
}

async function ensureMicPermission() {
  if (Platform.OS !== 'android') return true;
  try {
    const granted = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      {
        title: 'Micro Navi',
        message: "Navi a besoin du micro pour écouter « Hey Navi ».",
        buttonPositive: 'OK',
        buttonNegative: 'Annuler',
      }
    );
    return granted === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}

function clearHandlers() {
  if (!Voice) return;
  Voice.onSpeechStart = () => {};
  Voice.onSpeechEnd = () => {};
  Voice.onSpeechError = () => {};
  Voice.onSpeechResults = () => {};
  Voice.onSpeechPartialResults = () => {};
}

class RnVoiceEngine {
  constructor() {
    this._mode = null;
    this._wakeCallback = null;
    this._wakeWanted = false;
    this._dictation = null;
    this._restartTimer = null;
    this._isSpeakingGate = () => false;
    this._wakeMissLog = { text: '', at: 0 };
  }

  _logWakeMiss(transcript) {
    const t = String(transcript || '').trim();
    if (!t) return;
    if (t.split(/\s+/).length > 6) return;
    const now = Date.now();
    if (this._wakeMissLog.text === t && now - this._wakeMissLog.at < 2000) return;
    this._wakeMissLog = { text: t, at: now };
    console.log(`[voice] wake miss transcript=${t.slice(0, 80)}`);
  }

  get available() {
    return !!Voice;
  }

  setSpeakingGate(fn) {
    this._isSpeakingGate = typeof fn === 'function' ? fn : () => false;
  }

  async isSpeechAvailable() {
    if (!Voice) return false;
    try {
      const v = await Voice.isAvailable();
      return !!v;
    } catch {
      return false;
    }
  }

  _clearRestart() {
    if (this._restartTimer) {
      clearTimeout(this._restartTimer);
      this._restartTimer = null;
    }
  }

  async _destroy() {
    this._clearRestart();
    clearHandlers();
    if (!Voice) return;
    try {
      await Voice.destroy();
    } catch {
      // already stopped
    }
    try {
      await Voice.cancel();
    } catch {
      // ignore
    }
  }

  async startWake(onDetected, options = {}) {
    this._wakeCallback = onDetected || null;
    this._wakeWanted = true;
    this._wakeAcceptDirectAuth = !!options.acceptDirectAuth;
    const wakeOpts = { acceptDirectAuth: this._wakeAcceptDirectAuth };
    if (!Voice) return false;
    if (this._mode === 'dictation') return false;
    if (!(await ensureMicPermission())) return false;
    if (!(await this.isSpeechAvailable())) return false;

    await this._destroy();
    this._mode = 'wake';

    Voice.onSpeechResults = (e) => {
      if (this._isSpeakingGate()) return;
      if (this._mode !== 'wake' || !this._wakeWanted) return;
      const transcript = e?.value?.[0] || '';
      if (!shouldTriggerWake(transcript, wakeOpts)) {
        this._logWakeMiss(transcript);
        return;
      }
      console.log(`[voice] wake hit engine=rn-voice transcript=${String(transcript).trim().slice(0, 80)}`);
      const cb = this._wakeCallback;
      this._mode = null;
      this._destroy().finally(() => {
        cb?.(commandFromWakeTranscript(transcript, wakeOpts), {
          transcript,
          engine: 'rn-voice',
        });
      });
    };

    Voice.onSpeechPartialResults = (e) => {
      if (this._isSpeakingGate()) return;
      if (this._mode !== 'wake' || !this._wakeWanted) return;
      const transcript = e?.value?.[0] || '';
      if (!shouldTriggerWake(transcript, wakeOpts)) {
        this._logWakeMiss(transcript);
        return;
      }
      console.log(`[voice] wake hit engine=rn-voice transcript=${String(transcript).trim().slice(0, 80)}`);
      const cb = this._wakeCallback;
      this._mode = null;
      this._destroy().finally(() => {
        cb?.(commandFromWakeTranscript(transcript, wakeOpts), {
          transcript,
          engine: 'rn-voice',
        });
      });
    };

    Voice.onSpeechEnd = () => {
      if (this._mode !== 'wake' || !this._wakeWanted) return;
      this._scheduleWakeRestart();
    };

    Voice.onSpeechError = (e) => {
      const code = String(e?.error?.code || e?.error?.message || '');
      if (code && !/7|no.?match|no.?speech/i.test(code)) {
        console.warn('[rn-voice] wake error:', code);
      }
      if (this._mode !== 'wake' || !this._wakeWanted) return;
      this._scheduleWakeRestart();
    };

    try {
      await Voice.start(LANG());
      return true;
    } catch (err) {
      console.warn('[voice] rn-voice wake start failed:', err?.message || err);
      this._mode = null;
      return false;
    }
  }

  _scheduleWakeRestart() {
    this._clearRestart();
    this._restartTimer = setTimeout(async () => {
      if (!this._wakeWanted || this._mode === 'dictation') return;
      this._mode = null;
      const ok = await this.startWake(this._wakeCallback);
      if (!ok) {
        console.log('[voice] rn-voice wake restart failed');
      }
    }, WAKE_RESTART_MS);
  }

  async stopWake() {
    this._wakeWanted = false;
    this._wakeCallback = null;
    this._clearRestart();
    if (this._mode === 'wake') {
      this._mode = null;
      await this._destroy();
    }
  }

  async startDictation({
    onPartial,
    onFinal,
    onError,
    onStart,
    silenceMs = SILENCE_MS,
    noSpeechTimeoutMs = NO_SPEECH_TIMEOUT_MS,
    dictationTimeoutMs = DICTATION_TIMEOUT_MS,
  } = {}) {
    if (!Voice) {
      onError?.('unavailable');
      return false;
    }
    if (this._mode === 'dictation') return false;
    if (!(await ensureMicPermission())) {
      onError?.('permission_denied');
      return false;
    }

    await this._destroy();

    const silence = Math.max(800, Number(silenceMs) || SILENCE_MS);
    const noSpeech = Math.max(2000, Number(noSpeechTimeoutMs) || NO_SPEECH_TIMEOUT_MS);
    const hardCap = Math.max(noSpeech, Number(dictationTimeoutMs) || DICTATION_TIMEOUT_MS);

    const session = {
      transcript: '',
      settled: false,
      timer: null,
      silence: null,
      noSpeech: null,
      heardSpeech: false,
      sawPartial: false,
      onFinal: onFinal || null,
      extended: false,
    };
    this._dictation = session;
    this._mode = 'dictation';

    const settle = async (text) => {
      if (session.settled) return;
      session.settled = true;
      if (session.timer) clearTimeout(session.timer);
      if (session.silence) clearTimeout(session.silence);
      if (session.noSpeech) clearTimeout(session.noSpeech);
      this._dictation = null;
      this._mode = null;
      clearHandlers();
      try {
        await Voice.stop();
      } catch {
        // ignore
      }
      onFinal?.(String(text || '').trim());
    };
    session.settle = settle;

    const armSilence = () => {
      if (!session.heardSpeech) return;
      if (session.silence) clearTimeout(session.silence);
      session.silence = setTimeout(() => {
        // Six-second silence already covers mid-clause pauses; do not extend
        // past the global endpoint budget.
        Voice.stop().catch(() => settle(session.transcript));
      }, silence);
    };

    const markSpeech = (transcript) => {
      if (!transcript) return;
      session.transcript = transcript;
      if (!session.heardSpeech) {
        session.heardSpeech = true;
        if (session.noSpeech) {
          clearTimeout(session.noSpeech);
          session.noSpeech = null;
        }
      }
    };

    Voice.onSpeechStart = () => {
      // The mic is only truly open here — everything before this is permission
      // prompts and tearing down the wake session.
      if (!session.settled) onStart?.();
    };

    Voice.onSpeechPartialResults = (e) => {
      const transcript = e?.value?.[0] || '';
      if (transcript) session.sawPartial = true;
      markSpeech(transcript);
      onPartial?.(transcript);
      armSilence();
    };

    Voice.onSpeechResults = (e) => {
      const transcript = e?.value?.[0] || '';
      markSpeech(transcript);
      // Only settle on final results if we already heard something; otherwise
      // keep waiting (Android often fires empty finals).
      if (session.heardSpeech) settle(session.transcript);
    };

    Voice.onSpeechEnd = () => {
      if (session.heardSpeech) settle(session.transcript);
      else if (!session.settled) {
        // Session ended with nothing — treat as empty.
        settle('');
      }
    };

    Voice.onSpeechError = (e) => {
      const code = String(e?.error?.code || e?.error?.message || 'unknown');
      if (/7|no.?match|no.?speech|aborted/i.test(code)) {
        settle(session.transcript);
        return;
      }
      onError?.(code);
      settle(session.transcript);
    };

    session.noSpeech = setTimeout(() => {
      if (!session.heardSpeech) settle('');
    }, noSpeech);
    session.timer = setTimeout(() => settle(session.transcript), hardCap);

    try {
      await Voice.start(LANG());
      // Do NOT arm silence here — wait for first speech.
      return true;
    } catch (err) {
      console.warn('[rn-voice] dictation start failed:', err?.message || err);
      onError?.('start_failed');
      await settle('');
      return false;
    }
  }

  async stopDictation() {
    if (this._mode !== 'dictation') return;
    const session = this._dictation;
    try {
      await Voice?.stop();
    } catch {
      await session?.settle?.(session.transcript || '');
    }
  }

  async cancelDictation() {
    if (this._mode !== 'dictation') return;
    const session = this._dictation;
    if (session) session.settled = true;
    if (session?.timer) clearTimeout(session.timer);
    if (session?.silence) clearTimeout(session.silence);
    if (session?.noSpeech) clearTimeout(session.noSpeech);
    this._dictation = null;
    this._mode = null;
    await this._destroy();
    // Callers await a turn that only ever completes through onFinal. Dropping
    // the utterance is the point of a cancel; leaving the caller hanging is not.
    session?.onFinal?.('');
  }
}

export const rnVoiceEngine = new RnVoiceEngine();
export default rnVoiceEngine;
