/**
 * NAVI — the voice, in both directions.
 *
 * Stack (preferred → fallback):
 *   Wake:     expo-speech-recognition → @react-native-voice/voice → whisper (when ready)
 *   Dictation:expo-speech-recognition → @react-native-voice/voice
 *   TTS:      expo-speech
 *   Convo:    turn-based listen → handle → speak → listen (Hey Navi / mic)
 */

import * as Speech from 'expo-speech';

import { markdownToSpeech } from '@/services/calculations/markdown';
import {
  startBackgroundListen,
  stopBackgroundListen,
} from '@/services/voice/backgroundListen';
import {
  WAKE_CONTEXTUAL_STRINGS,
  WAKE_PHRASES,
  commandFromWakeTranscript,
  classifyUtterance,
  isStopPhrase,
  randomExitMessage,
  shouldTriggerWake,
  stripWakePhrase,
} from '@/services/voice/phrases';
import { getVoicePreferences } from '@/services/voice/voicePreferences';
import { emitVoice } from '@/services/voice/voiceEvents';
import rnVoiceEngine from '@/services/voice/rnVoiceEngine';
import whisperEngine from '@/services/voice/whisperEngine';

let ExpoSpeechRecognitionModule = null;
try {
  ExpoSpeechRecognitionModule = require('expo-speech-recognition').ExpoSpeechRecognitionModule;
} catch {
  console.warn('Native Speech Recognition module not available in Expo Go.');
}

const VOICE_CONFIG = {
  language: 'fr-FR',
  pitch: 1.1,
  rate: 0.95,
};

function liveVoiceConfig() {
  const prefs = getVoicePreferences();
  return {
    ...VOICE_CONFIG,
    pitch: typeof prefs.speechPitch === 'number' ? prefs.speechPitch : VOICE_CONFIG.pitch,
    rate: typeof prefs.speechRate === 'number' ? prefs.speechRate : VOICE_CONFIG.rate,
  };
}

const LANG = 'fr-FR';
const DICTATION_TIMEOUT_MS = 18000;
const SILENCE_MS = 2800;
const NO_SPEECH_TIMEOUT_MS = 10000;
const POST_TTS_GRACE_MS = 800;
const CONVO_IDLE_EXITS = 2;
/**
 * How long the platform endpointer waits before calling a turn finished.
 *
 * Deliberately far below `SILENCE_MS`. That 2.8s is the backstop for when the
 * recogniser never endpoints at all, and waiting it out after every sentence is
 * long enough that the mic reads as stuck. The OS endpointer is better at this
 * than a flat timer — it can tell a breath from a full stop — so it gets a
 * tighter budget and the timer only catches what it misses.
 */
const ENDPOINT_SILENCE_MS = 1200;
/** Voxtral records to a hard cap, so it gets a tighter budget than the OS
 *  recogniser, which ends by itself the moment the user stops talking. */
const VOXTRAL_MAX_MS = 15000;
const VOXTRAL_SILENCE_MS = 1500;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class NaviVoiceService {
  constructor() {
    this.isSpeaking = false;
    this.isEnabled = true;
    this.onSpeakStart = null;
    this.onSpeakEnd = null;
    // MICROPHONE EDGES. `isListening` was a getter nobody could subscribe to,
    // so the indicator polled it four times a second and still lagged a quarter
    // second behind. These fire the moment the mode changes.
    //
    // `onListenEnd` is the important one: it marks the start of the pause
    // between the user finishing and Navi answering, which used to look
    // identical to idle — the exact moment someone repeats themselves.
    this.onListenStart = null;
    this.onListenEnd = null;
    this.onThinking = null;
    // Fired when conversation / dictation fully returns to wake-only standby.
    this.onIdle = null;

    this._mode = null;
    this._engine = null; // 'whisper' | 'rn-voice' | 'expo' | 'voxtral'
    this._subscriptions = [];
    this._wakeCallback = null;
    this._wakeWanted = false;
    this._wakeAcceptDirectAuth = false;
    this._dictation = null;
    this._voxtral = null;
    this._bgEnabled = true;
    this._conversation = null;
    this._suppressWakeResume = false;
    this._wakeResumeTimer = null;
    this._turnId = 0;
    this._listenAbortId = 0;

    rnVoiceEngine.setSpeakingGate(() => this.isSpeaking);
    whisperEngine.setSpeakingGate(() => this.isSpeaking);

    if (whisperEngine.available) {
      whisperEngine.ensureReady().catch(() => {});
    }
  }

  // --- state, announced once, to everybody -----------------------------------
  //
  // The `onXxx` slots are still called so nothing that already sets one breaks,
  // but no COMPONENT writes them any more: two subscribers sharing one slot is
  // what left the mic stuck on « J'écoute ». They subscribe to the bus instead
  // (`services/voice/voiceEvents`), where unsubscribing cannot detach anyone
  // else. See `services/__manual__/voiceEvents.check.js`.
  //
  // The listen/speak edges resolve to a state here rather than in each
  // subscriber, so the chip and the docked mic cannot disagree about what the
  // end of a turn means.

  _voiceSpeakStart() {
    this.onSpeakStart?.();
    emitVoice('speaking');
  }

  _voiceSpeakEnd() {
    this.onSpeakEnd?.();
    if (this.isListening) emitVoice('listening');
    else if (this.inConversation) emitVoice('thinking');
    else emitVoice('idle');
  }

  _voiceListenStart() {
    this.onListenStart?.();
    emitVoice('listening');
  }

  _voiceListenEnd() {
    this.onListenEnd?.();
    // Still in a conversation → the pause before the next turn is `thinking`,
    // never `idle`: idle reads as "it stopped listening to me" and is exactly
    // when someone repeats themselves. Session over → standby, and « J'écoute »
    // must not survive it.
    if (this.isSpeaking) emitVoice('speaking');
    else if (this.inConversation) emitVoice('thinking');
    else emitVoice('idle');
  }

  _voiceIdle() {
    this.onIdle?.();
    emitVoice('idle');
  }

  get isAvailable() {
    return !!(
      ExpoSpeechRecognitionModule ||
      rnVoiceEngine.available ||
      whisperEngine.available
    );
  }

  get isListening() {
    return this._mode === 'dictation' || !!this._conversation?.listening;
  }

  get inConversation() {
    return !!this._conversation?.active;
  }

  get activeEngine() {
    return this._engine;
  }

  setSpeechConfig({ rate, pitch } = {}) {
    if (typeof rate === 'number') VOICE_CONFIG.rate = rate;
    if (typeof pitch === 'number') VOICE_CONFIG.pitch = pitch;
  }

  // ── Parler (TTS Core) ────────────────────
  async speak(text, options = {}) {
    const prefs = getVoicePreferences();
    if (prefs.voiceEnabled === false) return;
    if (!this.isEnabled || !text) return;
    await this.stop();

    this.isSpeaking = true;
    this._voiceSpeakStart();

    return new Promise((resolve) => {
      const finish = () => {
        this.isSpeaking = false;
        this._voiceSpeakEnd();
        resolve();
      };

      Speech.speak(text, {
        ...liveVoiceConfig(),
        ...options,
        onStart: () => {
          this.isSpeaking = true;
          this._voiceSpeakStart();
        },
        onDone: finish,
        onError: finish,
        onStopped: finish,
      });
    });
  }

  async stop() {
    if (this.isSpeaking) {
      await Speech.stop();
      this.isSpeaking = false;
      this._voiceSpeakEnd();
    }
  }

  async _waitUntilNotSpeaking() {
    if (!this.isSpeaking) return;
    await new Promise((resolve) => {
      const prev = this.onSpeakEnd;
      this.onSpeakEnd = () => {
        prev?.();
        this.onSpeakEnd = prev;
        resolve();
      };
      // Safety: never hang forever if onSpeakEnd was already fired.
      setTimeout(resolve, 60000);
    });
    // Drain if still flagged.
    let spins = 0;
    while (this.isSpeaking && spins < 100) {
      await sleep(50);
      spins += 1;
    }
  }

  toggle() {
    this.isEnabled = !this.isEnabled;
    if (!this.isEnabled) this.stop();
    return this.isEnabled;
  }

  welcomeGreeting() {
    return this.speak(
      "Salut ! Moi c'est Navi, ton assistant personnel. " +
        "Dis « Hey Navi » ou « C'est parti » pour commencer, " +
        "ou « connexion » pour aller directement au compte."
    );
  }

  authGreeting(mode) {
    if (mode === 'login') {
      return this.speak(
        "Content de te revoir ! Dis « Hey Navi » pour te connecter à la voix, " +
          "ou tape ton email et ton mot de passe."
      );
    }
    return this.speak(
      "Bienvenue ! Dis « Hey Navi » et je te guide pour créer ton compte, " +
        "ou remplis les champs à la main."
    );
  }

  authFieldFocus(field) {
    const prompts = {
      name: 'Entre ton prénom.',
      email: 'Maintenant, tape ton adresse email.',
      password: 'Super ! Choisis un mot de passe sécurisé. Je ne regarde pas, promis !',
    };
    return this.speak(prompts[field] || '');
  }

  authSuccess() {
    return this.speak("Parfait ! Bienvenue dans l'aventure Navi !");
  }

  chatResponse(text) {
    const spoken = markdownToSpeech(text);
    if (!spoken) return Promise.resolve();
    return this.speak(spoken);
  }

  /**
   * Speak while a conversation loop may be listening — pause the mic first so
   * Navi does not transcribe itself, then resume the loop.
   */
  async speakAside(text) {
    const conv = this._conversation;
    if (conv?.active) {
      conv.paused = true;
      conv.skipEmpty = true;
      this.cancelDictation();
      await sleep(120);
    }
    try {
      await this.chatResponse(text);
      await sleep(POST_TTS_GRACE_MS);
    } finally {
      if (conv?.active) conv.paused = false;
    }
  }

  readScreen(text) {
    return this.speak(text);
  }

  // ── Expo recogniser plumbing ──

  _clearSubscriptions() {
    for (const subscription of this._subscriptions.splice(0)) {
      try {
        subscription.remove();
      } catch {
        // ignore
      }
    }
  }

  _teardownExpo() {
    this._clearSubscriptions();
    if (this._dictation?.timer) clearTimeout(this._dictation.timer);
    if (this._dictation?.silence) clearTimeout(this._dictation.silence);
    if (this._dictation?.noSpeech) clearTimeout(this._dictation.noSpeech);
    this._dictation = null;
    if (ExpoSpeechRecognitionModule && this._mode) {
      try {
        ExpoSpeechRecognitionModule.abort();
      } catch {
        // ignore
      }
    }
    if (this._engine === 'expo') {
      this._mode = null;
      this._engine = null;
    }
  }

  async _ensureExpoPermission() {
    if (!ExpoSpeechRecognitionModule) return false;
    try {
      const current = await ExpoSpeechRecognitionModule.getPermissionsAsync();
      if (current?.granted) return true;
      const asked = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      return !!asked?.granted;
    } catch (err) {
      console.warn('Speech recognition permission error:', err?.message || err);
      return false;
    }
  }

  async _pauseWakeEngines() {
    await whisperEngine.stopWake();
    // Keep _wakeWanted; only stop the native sessions.
    const wanted = this._wakeWanted;
    const cb = this._wakeCallback;
    await rnVoiceEngine.stopWake();
    this._wakeWanted = wanted;
    this._wakeCallback = cb;
    if (this._mode === 'wake' && this._engine === 'expo') this._teardownExpo();
    if (this._mode === 'wake') {
      this._mode = null;
      this._engine = null;
    }
  }

  async _syncBackground() {
    if (!this._bgEnabled || !this._wakeWanted || this._conversation?.active) {
      if (!this._wakeWanted) await stopBackgroundListen();
      return;
    }
    await startBackgroundListen({
      onBecomeActive: () => {
        if (this._wakeWanted && this._mode !== 'dictation' && !this._conversation?.active) {
          this.startWakeWordListener(this._wakeCallback);
        }
      },
    });
  }

  _scheduleWakeResume() {
    if (this._suppressWakeResume || this._conversation?.active) return;
    if (!this._wakeWanted) return;
    // One pending resume at a time. Cancelling a turn walks through both
    // `settle` and `cancelDictation`, and two overlapping restarts leave Android
    // reporting a busy recogniser that then wakes for nothing.
    if (this._wakeResumeTimer) clearTimeout(this._wakeResumeTimer);
    this._wakeResumeTimer = setTimeout(() => {
      this._wakeResumeTimer = null;
      if (this._wakeWanted && !this._mode && !this._conversation?.active) {
        this.startWakeWordListener(this._wakeCallback);
      }
    }, 400);
  }

  // ── Wake Word Listener ───────────────────

  async startWakeWordListener(onDetected, options = {}) {
    this._wakeCallback = onDetected || null;
    this._wakeWanted = true;
    if (typeof options.acceptDirectAuth === 'boolean') {
      this._wakeAcceptDirectAuth = options.acceptDirectAuth;
    }
    const wakeOpts = { acceptDirectAuth: !!this._wakeAcceptDirectAuth };

    if (this._mode === 'dictation' || this._conversation?.active) return false;

    const wrap = (cmd, meta) => {
      this._mode = null;
      this._engine = null;
      onDetected?.(cmd, meta);
    };

    // 1) Expo continuous — fast, no model download
    if (ExpoSpeechRecognitionModule && (await this._ensureExpoPermission())) {
      this._teardownExpo();
      try {
        this._subscriptions.push(
          ExpoSpeechRecognitionModule.addListener('result', (event) => {
            if (this.isSpeaking || this._conversation?.active) return;
            const transcript = event?.results?.[0]?.transcript || '';
            if (!shouldTriggerWake(transcript, wakeOpts)) return;

            const callback = this._wakeCallback;
            this._teardownExpo();
            callback?.(commandFromWakeTranscript(transcript, wakeOpts), {
              transcript,
              engine: 'expo',
            });
          })
        );

        this._subscriptions.push(
          ExpoSpeechRecognitionModule.addListener('end', () => {
            if (this._mode !== 'wake' || !this._wakeWanted || this._conversation?.active) return;
            this._mode = null;
            setTimeout(() => {
              if (this._wakeWanted && !this._mode && !this._conversation?.active) {
                this.startWakeWordListener(this._wakeCallback);
              }
            }, 600);
          })
        );

        this._subscriptions.push(
          ExpoSpeechRecognitionModule.addListener('error', (event) => {
            if (event?.error && event.error !== 'no-speech') {
              console.warn('Wake-word recognition error:', event.error);
            }
          })
        );

        ExpoSpeechRecognitionModule.start({
          lang: LANG,
          interimResults: true,
          continuous: true,
          contextualStrings: WAKE_CONTEXTUAL_STRINGS,
        });
        this._mode = 'wake';
        this._engine = 'expo';
        await this._syncBackground();
        return true;
      } catch (err) {
        console.warn('Expo wake start failed:', err?.message || err);
        this._teardownExpo();
      }
    }

    // 2) @react-native-voice/voice
    if (rnVoiceEngine.available) {
      const ok = await rnVoiceEngine.startWake(wrap, wakeOpts);
      if (ok) {
        this._engine = 'rn-voice';
        this._mode = 'wake';
        await this._syncBackground();
        return true;
      }
    }

    // 3) Whisper only when models are already ready (avoid dead wake during download)
    if (whisperEngine.isReady) {
      const ok = await whisperEngine.startWake(wrap, wakeOpts);
      if (ok) {
        this._engine = 'whisper';
        this._mode = 'wake';
        await this._syncBackground();
        return true;
      }
    }

    console.log('Wake-word recognition disabled (no native STT module).');
    return false;
  }

  async stopWakeWordListener() {
    this._wakeWanted = false;
    this._wakeCallback = null;
    await whisperEngine.stopWake();
    await rnVoiceEngine.stopWake();
    if (this._mode === 'wake' && this._engine === 'expo') this._teardownExpo();
    this._mode = null;
    this._engine = null;
    await stopBackgroundListen();
  }

  // ── Dictation ────────────────────────────

  async isOnDeviceAvailable(lang = LANG) {
    if (!ExpoSpeechRecognitionModule) return false;
    try {
      const supported = await ExpoSpeechRecognitionModule.getSupportedLocales({});
      const locales = supported?.installedLocales || [];
      return locales.some((locale) => String(locale).toLowerCase().startsWith(lang.slice(0, 2)));
    } catch {
      return false;
    }
  }

  async _startExpoDictation({
    onPartial,
    onFinal,
    onError,
    onStart,
    onDevice = false,
    secret = false,
    // No defaults here on purpose: the fallbacks live below, so that an omitted
    // value stays distinguishable from one a caller deliberately asked for.
    silenceMs,
    noSpeechTimeoutMs,
    dictationTimeoutMs,
  } = {}) {
    if (!ExpoSpeechRecognitionModule) {
      onError?.('unavailable');
      return false;
    }
    if (!(await this._ensureExpoPermission())) {
      onError?.('permission_denied');
      return false;
    }

    this._teardownExpo();

    const silence = Math.max(800, Number(silenceMs) || SILENCE_MS);
    const noSpeech = Math.max(2000, Number(noSpeechTimeoutMs) || NO_SPEECH_TIMEOUT_MS);
    const hardCap = Math.max(noSpeech, Number(dictationTimeoutMs) || DICTATION_TIMEOUT_MS);
    // A caller that named its own silence had a reason — the password step wants
    // 5s so letter-by-letter dictation is not cut in half. Everyone else gets
    // the responsive default rather than the generous backstop.
    const endpointSilence = Number(silenceMs) > 0 ? silence : ENDPOINT_SILENCE_MS;

    const session = {
      transcript: '',
      settled: false,
      timer: null,
      silence: null,
      noSpeech: null,
      heardSpeech: false,
      settle: null,
    };
    this._dictation = session;

    const settle = (text) => {
      if (session.settled) return;
      session.settled = true;
      if (session.timer) clearTimeout(session.timer);
      if (session.silence) clearTimeout(session.silence);
      if (session.noSpeech) clearTimeout(session.noSpeech);
      this._clearSubscriptions();
      this._dictation = null;
      const wasListening = this._mode === 'dictation';
      this._mode = null;
      this._engine = null;
      // Must fire HERE: clearing `_mode` before `finish()` used to skip
      // onListenEnd, so the UI stayed on « J'écoute » forever.
      if (wasListening) this._voiceListenEnd();
      onFinal?.(String(text || '').trim());
    };
    session.settle = settle;

    const armSilence = () => {
      if (!session.heardSpeech) return;
      if (session.silence) clearTimeout(session.silence);
      session.silence = setTimeout(() => {
        try {
          ExpoSpeechRecognitionModule.stop();
        } catch {
          settle(session.transcript);
        }
      }, silence);
    };

    const markSpeech = () => {
      if (session.heardSpeech) return;
      session.heardSpeech = true;
      if (session.noSpeech) {
        clearTimeout(session.noSpeech);
        session.noSpeech = null;
      }
      // Speech detected cancels the no-speech timer, so something else has to
      // bound the turn. Arming here covers the case where the recogniser hears
      // the user but never produces a transcript — otherwise the only way out
      // is the 18s hard cap, with the mic wide open the whole time.
      armSilence();
    };

    try {
      // The mic is not actually open until the recogniser says so. Telling the
      // user "je t'écoute" before that costs them the first word of every turn,
      // because permission checks and tearing down the wake session are async.
      this._subscriptions.push(
        ExpoSpeechRecognitionModule.addListener('start', () => {
          if (!session.settled) onStart?.();
        })
      );

      // Partials can lag seconds behind on Android. Without this the no-speech
      // timer settles the turn empty while the user is mid-sentence, which is
      // exactly what "Navi isn't listening" feels like from the outside.
      this._subscriptions.push(
        ExpoSpeechRecognitionModule.addListener('speechstart', markSpeech)
      );

      this._subscriptions.push(
        ExpoSpeechRecognitionModule.addListener('result', (event) => {
          const transcript = event?.results?.[0]?.transcript || '';
          if (transcript) {
            session.transcript = transcript;
            markSpeech();
          }
          if (event?.isFinal && session.heardSpeech) {
            settle(session.transcript);
            return;
          }
          if (transcript) {
            onPartial?.(transcript);
            armSilence();
          }
        })
      );

      this._subscriptions.push(
        ExpoSpeechRecognitionModule.addListener('end', () => {
          settle(session.transcript);
        })
      );

      this._subscriptions.push(
        ExpoSpeechRecognitionModule.addListener('error', (event) => {
          const code = event?.error || 'unknown';
          if (code === 'no-speech' || code === 'aborted') {
            settle(session.transcript);
            return;
          }
          onError?.(code);
          settle(session.transcript);
        })
      );

      session.noSpeech = setTimeout(() => {
        if (!session.heardSpeech) settle('');
      }, noSpeech);
      session.timer = setTimeout(() => settle(session.transcript), hardCap);

      ExpoSpeechRecognitionModule.start({
        lang: LANG,
        interimResults: true,
        // `false` is what makes the recogniser end the session itself when the
        // user stops talking — the auto-stop. Our timers below are the backstop
        // for when the platform endpointer never fires.
        continuous: false,
        // Password / secrets: no punctuation so "1, 2, 3" does not break PINs.
        addsPunctuation: !onDevice && !secret,
        requiresOnDeviceRecognition: !!onDevice,
        // Android's default endpointer cuts in well under a second, which turns
        // a normal pause mid-sentence into a submitted half-question. The
        // minimum length stops it declaring "no speech" before the user has had
        // a chance to start.
        androidIntentOptions: {
          EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS: endpointSilence,
          EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS: Math.round(
            endpointSilence / 2
          ),
          EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS: 1000,
        },
      });
      this._mode = 'dictation';
      this._voiceListenStart();
      this._engine = 'expo';
      return true;
    } catch (err) {
      console.warn('Dictation error:', err?.message || err);
      onError?.('start_failed');
      settle('');
      return false;
    }
  }

  /**
   * Record the whole utterance, upload it, get text back.
   *
   * Batch STT buys contextual biasing (spelled-out emails, "med.tn") at the cost
   * of every signal that tells a user they are being heard: no live transcript,
   * no platform endpointer, and a network round trip before anything appears.
   * That is a fair trade on a "dictate your email" step and a bad one in the
   * conversation loop, which is why only the caller decides.
   *
   * @returns {Promise<'delivered'|'cancelled'|'skipped'|'unavailable'>} `skipped`
   *   means it ran and heard nothing; `unavailable` means it never ran at all.
   */
  async _tryVoxtralDictation({ finish, silenceMs, noSpeechTimeoutMs, dictationTimeoutMs } = {}) {
    let control = null;
    let text = '';
    try {
      const {
        createVoiceControl,
        isVoxtralRecordingAvailable,
        voxtralDictate,
      } = require('@/services/voice/voxtralTranscribe');
      if (!isVoxtralRecordingAvailable()) return 'unavailable';

      control = createVoiceControl();
      this._voxtral = control;
      this._mode = 'dictation';
      this._engine = 'voxtral';
      // Batch STT gives the user no live transcript, so the status chip is the
      // only thing telling them the mic is open. Same edge as the other engines.
      this._voiceListenStart();

      text = await voxtralDictate({
        control,
        purpose: 'utterance',
        maxMs: Math.min(Number(dictationTimeoutMs) || DICTATION_TIMEOUT_MS, VOXTRAL_MAX_MS),
        silenceMs: Number(silenceMs) || VOXTRAL_SILENCE_MS,
        noSpeechMs: Number(noSpeechTimeoutMs) || NO_SPEECH_TIMEOUT_MS,
      });
    } catch (err) {
      console.warn('[voice] voxtral dictation failed:', err?.message || err);
      text = '';
    }

    if (!control) return 'unavailable';
    // `cancelDictation` clears `_voxtral`, and may already have handed the mic
    // to a newer session — that one owns the state now, so do not touch it.
    if (this._voxtral !== control) return 'cancelled';

    this._voxtral = null;
    this._mode = null;
    this._engine = null;
    // The mic is shut whatever the outcome below turns out to be, and this runs
    // before `finish()` clears nothing — so the listen edge is emitted here
    // rather than there, exactly once per turn.
    this._voiceListenEnd();

    if (control.cancelled) return 'cancelled';
    if (!text) return 'skipped';
    finish(text, 'voxtral');
    return 'delivered';
  }

  async startDictation({
    onPartial,
    onFinal,
    onError,
    onStart,
    onDevice = false,
    secret = false,
    preferVoxtral = false,
    silenceMs,
    noSpeechTimeoutMs,
    dictationTimeoutMs,
  } = {}) {
    if (this._mode === 'dictation') return false;
    await this.stop();
    await this._pauseWakeEngines();

    // A cancelled engine can still deliver one last callback after the mic has
    // been handed to the next turn. Tag the turn so a straggler reports its text
    // but never clears the live session's state out from under it.
    const turn = ++this._turnId;
    const finish = (text, engine) => {
      if (this._turnId === turn) {
        const wasListening = this._mode === 'dictation';
        this._mode = null;
        this._engine = null;
        // The UI leaves « J'écoute » on the same edge the mic actually closes.
        // Guarded by the turn check with everything else: a straggler must not
        // pull the status out from under the session that now owns the mic.
        if (wasListening) this._voiceListenEnd();
      }
      onFinal?.(String(text || '').trim());
      this._scheduleWakeResume();
      void engine;
    };

    const budget = { silenceMs, noSpeechTimeoutMs, dictationTimeoutMs };

    // Voxtral batch for non-secret turns only — never password audio.
    if (preferVoxtral && !secret && !onDevice) {
      // Batch has no "starting" event to wait for; the mic is live as soon as
      // the recorder is prepared, which is inside the call below.
      onStart?.();
      const outcome = await this._tryVoxtralDictation({ finish, ...budget });
      if (outcome === 'delivered') return true;
      // A cancelled turn must not fall through: reopening the mic one line after
      // the user pressed stop is the single most confusing thing voice can do.
      if (outcome === 'cancelled') return false;
    }

    // Prefer Expo dictation (more reliable in this Expo app). RN Voice fallback.
    if (ExpoSpeechRecognitionModule) {
      const ok = await this._startExpoDictation({
        onPartial,
        onFinal: (text) => finish(text, 'expo'),
        onError,
        onStart,
        onDevice,
        secret,
        ...budget,
      });
      if (ok) return true;
    }

    if (rnVoiceEngine.available && !onDevice) {
      this._mode = 'dictation';
      this._voiceListenStart();
      this._engine = 'rn-voice';
      const ok = await rnVoiceEngine.startDictation({
        onPartial,
        onFinal: (text) => finish(text, 'rn-voice'),
        onError: (code) => {
          this._mode = null;
          this._engine = null;
          onError?.(code);
        },
        onStart,
        ...budget,
      });
      if (ok) return true;
      this._mode = null;
      this._engine = null;
    }

    // Last resort — Expo Go and anywhere else without a native recogniser. Worse
    // to talk to, but it is the difference between degraded voice and none.
    if (!preferVoxtral && !secret && !onDevice) {
      onStart?.();
      const outcome = await this._tryVoxtralDictation({ finish, ...budget });
      if (outcome === 'delivered') return true;
      // Ran but heard nothing: an empty turn, not a broken mic. Reporting
      // 'unavailable' here would tell the user to go install the app.
      if (outcome === 'cancelled' || outcome === 'skipped') return false;
    }

    onError?.('unavailable');
    return false;
  }

  /** End the current utterance and deliver whatever was heard. */
  stopDictation() {
    if (this._mode !== 'dictation') return;
    if (this._engine === 'voxtral') {
      this._voxtral?.stop();
      return;
    }
    if (this._engine === 'rn-voice') {
      rnVoiceEngine.stopDictation();
      return;
    }
    if (this._engine === 'voxtral') {
      // Voxtral has no partial stop — cancel settles the turn empty.
      this.cancelDictation();
      return;
    }
    const session = this._dictation;
    try {
      ExpoSpeechRecognitionModule?.stop();
    } catch {
      session?.settle?.(session.transcript || '');
      this._teardownExpo();
      this._voiceListenEnd();
    }
  }

  /** Drop the current utterance without delivering it. */
  cancelDictation() {
    if (this._mode !== 'dictation') return;
    const engine = this._engine;
    this._turnId += 1;

    if (engine === 'voxtral') {
      this._voxtral?.cancel();
      this._voxtral = null;
    } else if (engine === 'rn-voice') {
      rnVoiceEngine.cancelDictation();
    } else {
      const session = this._dictation;
      this._teardownExpo();
      // Resolve the turn rather than abandoning it: `_listenOneTurn` only ever
      // settles through `onFinal`/`onError`, so a silent abort leaves the
      // conversation loop awaiting a promise that can never resolve.
      session?.settle?.('');
    }

    // Every engine, every path. A `_mode` stuck on 'dictation' makes every later
    // startDictation() early-return false, and a mic that quietly refuses to
    // open again is indistinguishable from one that broke.
    this._dictation = null;
    this._mode = null;
    this._engine = null;
    // Nothing here goes through `finish()`, so the status edge has to be emitted
    // on the way out or « J'écoute » stays on screen after the user cancelled.
    this._voiceListenEnd();
    this._scheduleWakeResume();
  }

  /**
   * Stop listening now, and stay stopped.
   *
   * `speakThenListen` retries a turn it heard nothing on — by design, because a
   * user who hesitated should not have to tap again. Cancelling only the
   * dictation therefore reopens the mic a moment later, so a "stop" button wired
   * to `cancelDictation` alone looks broken. This tells the retry loop too.
   */
  abortListening() {
    this._listenAbortId += 1;
    this.cancelDictation();
  }

  async _listenOneTurn({
    onPartial,
    onStart,
    onDevice = false,
    secret = false,
    preferVoxtral = false,
    silenceMs,
    noSpeechTimeoutMs,
    dictationTimeoutMs,
  } = {}) {
    return new Promise((resolve) => {
      this.startDictation({
        onDevice,
        secret,
        preferVoxtral,
        silenceMs,
        noSpeechTimeoutMs,
        dictationTimeoutMs,
        onPartial: onPartial || undefined,
        onStart: onStart || undefined,
        onFinal: (text) => resolve(String(text || '').trim()),
        onError: () => resolve(''),
      }).then((started) => {
        if (!started) resolve('');
      });
    });
  }

  /**
   * Speak a prompt, then listen until the user answers.
   * Quiet empty retry once before speaking emptyPrompt.
   */
  async speakThenListen({
    say,
    retries = 1,
    onDevice = false,
    secret = false,
    preferVoxtral = false,
    onPartial = null,
    onStart = null,
    emptyPrompt = "Je n'ai rien entendu. Réessayez.",
    quietEmptyRetries = 1,
    silenceMs,
    noSpeechTimeoutMs,
    dictationTimeoutMs,
  } = {}) {
    // Pause conversation loop so we don't fight over the mic (auth / agent ask).
    const conv = this._conversation;
    if (conv?.active) {
      conv.paused = true;
      conv.skipEmpty = true;
      this.cancelDictation();
      await sleep(120);
    }

    const guard = this._listenAbortId;
    const aborted = () => guard !== this._listenAbortId;

    try {
      if (say) await this.speak(say);
      await sleep(POST_TTS_GRACE_MS);

      let attempts = 0;
      const maxAttempts = Math.max(1, 1 + Number(retries) || 0);
      let quietLeft = Math.max(0, Number(quietEmptyRetries) || 0);

      while (attempts < maxAttempts) {
        if (aborted()) return { text: '', ok: false, reason: 'cancelled' };

        const heard = await this._listenOneTurn({
          onPartial,
          onStart,
          onDevice,
          secret,
          preferVoxtral,
          silenceMs,
          noSpeechTimeoutMs,
          dictationTimeoutMs,
        });
        if (aborted()) return { text: '', ok: false, reason: 'cancelled' };
        if (heard) return { text: heard, ok: true };

        if (quietLeft > 0) {
          quietLeft -= 1;
          continue;
        }

        attempts += 1;
        if (attempts < maxAttempts && emptyPrompt) {
          await this.speak(emptyPrompt);
          await sleep(POST_TTS_GRACE_MS);
        }
      }

      return { text: '', ok: false, reason: 'empty' };
    } finally {
      if (conv?.active) {
        conv.paused = false;
      }
    }
  }

  // ── Conversation mode (turn-based) ───────

  /**
   * Keep listening for successive utterances without another mic tap.
   *
   * @param {object} opts
   * @param {(text: string) => void|Promise<void>} opts.onUtterance
   * @param {(partial: string) => void} [opts.onPartial]
   * @param {(listening: boolean) => void} [opts.onListeningChange]
   * @param {() => void} [opts.onIdleExit]
   * @param {string} [opts.seedUtterance] first command already heard (with wake)
   * @param {boolean} [opts.announce] speak a short "Oui ?" when opening empty
   */
  async enterConversation({
    onUtterance,
    onPartial = null,
    onListeningChange = null,
    onIdleExit = null,
    seedUtterance = '',
    announce = false,
  } = {}) {
    if (!onUtterance) return false;

    if (this._conversation?.active) {
      // Already open — deliver seed into the same loop via utterance.
      const seed = String(seedUtterance || '').trim();
      if (seed) {
        await onUtterance(seed);
        await this._waitUntilNotSpeaking();
        await sleep(POST_TTS_GRACE_MS);
      }
      return true;
    }

    this._conversation = {
      active: true,
      listening: false,
      paused: false,
      skipEmpty: false,
      onUtterance,
      onPartial,
      onListeningChange,
      onIdleExit,
    };
    this._suppressWakeResume = true;
    await this._pauseWakeEngines();

    const seed = String(seedUtterance || '').trim();
    try {
      if (seed) {
        await onUtterance(seed);
      } else if (announce) {
        await this.speak('Oui ?');
      } else {
        // Bare wake / mic: let the host prompt (e.g. « Oui ? ») then we listen.
        await onUtterance('');
      }
    } catch (err) {
      console.warn('[voice] conversation open failed:', err?.message || err);
    }
    await this._waitUntilNotSpeaking();
    await sleep(POST_TTS_GRACE_MS);

    this._runConversationLoop();
    return true;
  }

  /** Pause turn loop while chat/agent handles a spoken utterance. */
  pauseConversationLoop() {
    const conv = this._conversation;
    if (conv?.active) conv.paused = true;
  }

  /** Resume listening after chat/agent finishes (does not exit conversation). */
  resumeConversationLoop() {
    const conv = this._conversation;
    if (!conv?.active) return;
    conv.paused = false;
    conv.skipEmpty = false;
  }

  async exitConversation({ resumeWake = true } = {}) {
    const conv = this._conversation;
    if (!conv) {
      this._voiceIdle();
      return;
    }
    const onIdleExit = conv.onIdleExit;
    conv.active = false;
    conv.listening = false;
    conv.onListeningChange?.(false);
    this._conversation = null;
    this._suppressWakeResume = false;
    this.cancelDictation();
    // Standby — not "thinking". Listeners (tab bar / chip) must leave J'écoute.
    this._voiceIdle();
    onIdleExit?.();
    if (resumeWake && this._wakeWanted) {
      this._scheduleWakeResume();
    }
  }

  async _runConversationLoop() {
    let emptyStreak = 0;
    while (this._conversation?.active) {
      const conv = this._conversation;
      while (conv.paused && this._conversation?.active) {
        await sleep(150);
      }
      if (!this._conversation?.active) break;

      // Streaming only, deliberately. The conversation loop is the one place
      // where the user is looking at the screen waiting to see themselves heard,
      // and batch STT shows nothing at all until the upload comes back — the mic
      // reads as dead for the whole utterance. `correctUtterance` in the root
      // layout already repairs what the OS recogniser mishears.
      const text = await this._listenOneTurn({
        onPartial: conv.onPartial || undefined,
        onStart: () => {
          if (!this._conversation?.active) return;
          conv.listening = true;
          conv.onListeningChange?.(true);
        },
      });

      if (!this._conversation?.active) break;

      conv.listening = false;
      conv.onListeningChange?.(false);

      if (!text) {
        if (conv.skipEmpty || conv.paused) {
          conv.skipEmpty = false;
          continue;
        }
        emptyStreak += 1;
        if (emptyStreak >= CONVO_IDLE_EXITS) {
          await this.speak("Je repasse en veille. Dis « Hey Navi » quand tu as besoin.");
          await this.exitConversation({ resumeWake: true });
          break;
        }
        continue;
      }

      emptyStreak = 0;

      // THREE KINDS, NOT TWO. This used to ask `isStopPhrase`, which answered
      // yes for « arrête », « arrête la vidéo » AND « cherche un hôtel, c'est
      // tout » alike — so a page instruction and a finished sentence both ended
      // the conversation, and the command was thrown away with it.
      const { kind, command } = classifyUtterance(text);

      if (kind === 'end_session') {
        await this.speak(randomExitMessage());
        await this.exitConversation({ resumeWake: true });
        break;
      }

      // « …, c'est tout » — the user has finished speaking, not finished with
      // us. Send what they said; `command` is the utterance with the trailing
      // phrase removed, and is empty when that was the whole thing.
      const utterance = kind === 'end_turn' ? command : text;
      if (!utterance) continue;

      try {
        await conv.onUtterance(utterance);
      } catch (err) {
        console.warn('[voice] utterance handler failed:', err?.message || err);
      }

      if (!this._conversation?.active) break;
      await this._waitUntilNotSpeaking();
      await sleep(POST_TTS_GRACE_MS);
    }
  }
}

const naviVoice = new NaviVoiceService();
export default naviVoice;
export { stripWakePhrase, WAKE_PHRASES, isStopPhrase };
