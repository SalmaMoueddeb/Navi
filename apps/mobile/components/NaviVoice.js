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
import { Platform } from 'react-native';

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
  shouldTriggerWake,
  stripWakePhrase,
} from '@/services/voice/phrases';
import { getVoicePreferences, saveVoicePreferences } from '@/services/voice/voicePreferences';
import { getVoiceLocale, getVoiceLanguage } from '@/services/voice/voiceLocale';
import { translate } from '@/constants/naviStrings';

/**
 * A spoken string, in the voice's current language.
 *
 * WHY NOT `useTranslate`. That is a hook and this is a module singleton with no
 * component around it. Reading the language from the same store the TTS locale
 * comes from is not a workaround — it is what keeps the words and the accent in
 * step by construction. There is no state in which Navi reads a French sentence
 * in an English voice, which is the failure this fixes: « Que voulez-vous
 * faire ? » pronounced by an American synthesiser is not a translation problem
 * the user can shrug off, it is unintelligible.
 */
const say = (key) => translate(getVoiceLanguage(), key);
import {
  CONSENT_ACCEPTED,
  CONSENT_DECLINED,
  needsConsentPrompt,
  isAffirmativeConsent,
  isNegativeConsent,
  normalizeConsent,
} from '@/services/voice/voiceConsent';
import * as speechQueue from '@/services/calculations/speechQueue';
import { emitVoice } from '@/services/voice/voiceEvents';
import rnVoiceEngine from '@/services/voice/rnVoiceEngine';
import whisperEngine from '@/services/voice/whisperEngine';

let ExpoSpeechRecognitionModule = null;
try {
  ExpoSpeechRecognitionModule = require('expo-speech-recognition').ExpoSpeechRecognitionModule;
} catch {
  console.warn('Native Speech Recognition module not available in Expo Go.');
}

// Speech recognition (wake word / dictation) puts the native iOS audio session
// into `.playAndRecord`, which iOS then routes to the earpiece by default. That
// session lingers after listening stops, so TTS played right after inherits the
// earpiece route unless we force the session back to plain `.playback` first.
let Audio = null;
let InterruptionModeIOS = null;
let InterruptionModeAndroid = null;
try {
  ({ Audio, InterruptionModeIOS, InterruptionModeAndroid } = require('expo-av'));
} catch {
  Audio = null;
}

// Haptics, required the same guarded way as expo-av: a missing native module
// must degrade to no cue, never take the voice loop down with it.
let Haptics = null;
try {
  Haptics = require('expo-haptics');
} catch {
  Haptics = null;
}

/**
 * The wordless "I did not get that".
 *
 * WHY NOT A SENTENCE. Every quiet stretch used to be answered with a full
 * spoken line. Once, that is useful. Repeated, it is an assistant talking over
 * a user who is probably already struggling to be understood — and each
 * utterance costs a second of TTS during which the mic is closed, so the
 * apology actively makes the next attempt harder.
 *
 * WHY A HAPTIC AND NOT A TONE. A tone needs an audio asset and there is none in
 * this project; adding one is a design decision with a file attached, not
 * something to invent here. The error haptic is available today, is not speech,
 * and — the part that matters for this app — reaches a user who cannot hear the
 * tone at all. If a sound is wanted later, play it alongside this rather than
 * instead of it.
 */
async function errorCue() {
  if (!Haptics?.notificationAsync) return;
  try {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  } catch {
    // A device with no haptic engine simply gets silence, which is the
    // behaviour being asked for anyway.
  }
}

async function routeTtsToSpeaker() {
  if (!Audio) return;
  try {
    await Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      staysActiveInBackground: false,
      interruptionModeIOS: InterruptionModeIOS?.DoNotMix,
      shouldDuckAndroid: true,
      interruptionModeAndroid: InterruptionModeAndroid?.DoNotMix,
      playThroughEarpieceAndroid: false,
    });
  } catch (err) {
    console.warn('[voice] failed to route TTS to speaker:', err?.message || err);
  }
}

const VOICE_CONFIG = {
  pitch: 1.1,
  rate: 0.95,
};

function liveVoiceConfig() {
  const prefs = getVoicePreferences();
  return {
    ...VOICE_CONFIG,
    // READ PER UTTERANCE, NOT CAPTURED ONCE. This used to be a constant
    // `language: 'fr-FR'` on the object above, which meant the voice kept
    // whichever language the app started in — switching to English gave an
    // English screen read aloud by a French voice. Reading it here means the
    // very next sentence is in the new language.
    language: getVoiceLocale(),
    pitch: typeof prefs.speechPitch === 'number' ? prefs.speechPitch : VOICE_CONFIG.pitch,
    rate: typeof prefs.speechRate === 'number' ? prefs.speechRate : VOICE_CONFIG.rate,
  };
}

/**
 * The recogniser's locale, as a function rather than a constant.
 *
 * Listening has to move with speaking. A recogniser left on `fr-FR` while the
 * user reads an English interface cannot understand what they say back — the
 * worst of the two failures, because it looks like the microphone is broken
 * rather than like a setting is wrong.
 */
const LANG = () => getVoiceLocale();
const DICTATION_TIMEOUT_MS = 18000;
/** Trailing silence that ends a user utterance (global voice policy). */
const SILENCE_MS = 6000;
const NO_SPEECH_TIMEOUT_MS = 12000;
const WAKE_RESUME_MS = Platform.OS === 'android' ? 800 : 400;
const MAX_WAKE_RESUME_FAILURES = 3;
const POST_TTS_GRACE_MS = 800;
const CONVO_IDLE_EXITS = 2;
/** Same 6s endpoint for the OS recogniser path. */
const ENDPOINT_SILENCE_MS = 6000;
/** Voxtral batch recording uses the same trailing-silence policy. */
const VOXTRAL_MAX_MS = 15000;
const VOXTRAL_SILENCE_MS = 6000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function logVoice(event, detail = '') {
  const suffix = detail ? ` ${detail}` : '';
  console.log(`[voice] ${event}${suffix}`);
}

class NaviVoiceService {
  constructor() {
    this.isSpeaking = false;
    // A TRAILING GUARD, PAST WHEN isSpeaking ITSELF SAYS TRUE ENDED. Room
    // echo and the microphone's own buffer tail outlive `onDone` by a beat —
    // the wake-word engine picked up "Navy a besoin de vous…", Navi's own
    // sentence, moments after `isSpeaking` had already flipped back to
    // false. `hasFloor` below holds the gate a little longer than the
    // narrower promise `isSpeaking` alone ever made.
    this._speechCooldownUntil = 0;
    // WHAT NAVI STILL OWES THE USER. `isSpeaking` covers one utterance;
    // this covers the whole floor, including the gap between two of them —
    // which is when the microphone used to open onto Navi's own voice.
    this._speech = speechQueue.createSpeechQueue();
    this._draining = null;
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
    this._guidedMicHold = 0;
    this._wakeResumeTimer = null;
    this._turnId = 0;
    this._listenAbortId = 0;
    this._wakeResumeFailures = 0;
    this._lastListenFailure = null;
    this._onWakeUnavailable = null;
    this._activationBusy = false;
    this._wakeMissLog = { text: '', at: 0 };

    // THE FLOOR, NOT THE UTTERANCE. Reading `isSpeaking` alone let the wake
    // engine hear Navi between two queued sentences — the log shows
    // `wake miss transcript=je tape`, which is Navi's own step narration.
    rnVoiceEngine.setSpeakingGate(() => this.isSpeaking || this.hasFloor);
    whisperEngine.setSpeakingGate(() => this.isSpeaking || this.hasFloor);

    // Defer model download/init — doing it in the constructor races first paint
    // and has hard-closed some Android dev builds on cold start.
    if (whisperEngine.available) {
      setTimeout(() => {
        whisperEngine.ensureReady().catch(() => {});
      }, 1500);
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

  /** Last failed listen reason: unavailable | permission_denied | empty | start_failed */
  get lastListenFailure() {
    return this._lastListenFailure;
  }

  clearListenFailure() {
    this._lastListenFailure = null;
  }

  setSpeechConfig({ rate, pitch } = {}) {
    if (typeof rate === 'number') VOICE_CONFIG.rate = rate;
    if (typeof pitch === 'number') VOICE_CONFIG.pitch = pitch;
  }

  // ── Parler (TTS Core) ────────────────────

  /**
   * Say this, after whatever Navi is already saying.
   *
   * THE LINE THAT USED TO BE HERE WAS `await this.stop()`, and it is why the
   * assistant never finished a sentence. Three speakers exist — the chat reply,
   * the agent's narration, the end-of-run summary — and each one killed the
   * last. It also opened the microphone into Navi's own voice, because the gap
   * between two cut-off utterances is a moment when `isSpeaking` is false.
   *
   * Now nothing Navi says interrupts anything else Navi says. Cutting in is an
   * explicit act (`interrupt()`), and only the user performs it.
   */
  async speak(text, options = {}) {
    const prefs = getVoicePreferences();
    if (prefs.voiceEnabled === false) return;
    if (!this.isEnabled || !text) return;
    // Do not stop() here — that would cancel queued utterances. Routing belongs
    // on the utterance that actually plays (_speakNow).

    const added = speechQueue.enqueue(this._speech, text, { source: speechQueue.SOURCE_NAVI });
    this._speech = added.queue;
    if (!added.accepted) return;
    if (added.dropped.length) {
      logVoice('speak', `queue_overflow dropped=${added.dropped.length}`);
    }

    // One drain at a time. A second caller adds to the queue and returns; the
    // drain already running will reach it.
    if (this._draining) return this._draining;
    this._draining = this._drainSpeech().finally(() => {
      this._draining = null;
    });
    return this._draining;
  }

  /** Say everything queued, in order, one at a time. */
  async _drainSpeech() {
    for (let guard = 0; guard < speechQueue.MAX_PENDING * 4; guard += 1) {
      const started = speechQueue.begin(this._speech);
      this._speech = started.queue;
      if (!started.item) return;
      try {
        await this._speakNow(started.item.text);
      } catch (err) {
        logVoice('speak', `failed ${err?.message || err}`);
      } finally {
        this._speech = speechQueue.finish(this._speech);
      }
    }
  }

  /**
   * The user cut in. Everything queued goes — see `speechQueue.interrupt`.
   */
  async interrupt() {
    const cut = speechQueue.interrupt(this._speech);
    this._speech = cut.queue;
    if (cut.cancelled.length) {
      logVoice('speak', `interrupted cancelled=${cut.cancelled.length}`);
    }
    await this.stop();
  }

  /**
   * Does Navi still owe the user a sentence? Includes what is only queued —
   * and the `POST_TTS_GRACE_MS` beat right after the last one ends.
   *
   * THE GAP THIS CLOSES. That grace period already existed, but only as an
   * explicit `await sleep(POST_TTS_GRACE_MS)` dropped into specific call
   * sequences (`_listenOneTurn`, the conversation loop) — never reaching the
   * WAKE-WORD engine's own gate (`setSpeakingGate`, below), which polls
   * `hasFloor` continuously and independently of those sequences. The wake
   * engine picked up "Navy a besoin de vous…" — Navi's own sentence — the
   * instant `isSpeaking` flipped back to false, because nothing in ITS gate
   * knew a grace period was supposed to apply too.
   */
  get hasFloor() {
    if (Date.now() < this._speechCooldownUntil) return true;
    return speechQueue.hasFloor(this._speech);
  }

  async _speakNow(text, options = {}) {
    this.isSpeaking = true;
    this._voiceSpeakStart();
    await routeTtsToSpeaker();

    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (safety) clearTimeout(safety);
        this.isSpeaking = false;
        this._speechCooldownUntil = Date.now() + POST_TTS_GRACE_MS;
        this._voiceSpeakEnd();
        resolve();
      };

      // Android TTS sometimes never fires onDone — that left isSpeaking=true and
      // blocked wake forever after a wake hit.
      const approxMs = Math.min(30000, 2500 + String(text).length * 80);
      const safety = setTimeout(() => {
        logVoice('speak', 'safety_timeout');
        Speech.stop().finally(finish);
      }, approxMs);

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

  /**
   * Wait until Navi has nothing left to say — not merely until this sentence ends.
   *
   * THE DISTINCTION IS THE WHOLE FIX FOR THE MICROPHONE. `isSpeaking` is false
   * in the gap between two queued utterances, and the conversation loop calls
   * this immediately before opening the mic. On the fnac.com session it opened
   * in exactly that gap and transcribed « voici ce que j'ai trouvé sur Fnac » —
   * Navi's own chat reply — as a user turn, which started a second agent run.
   *
   * Bounded: a TTS engine that never reports completion must not strand the
   * conversation with a microphone that never opens again.
   */
  async _waitUntilNotSpeaking() {
    const deadline = Date.now() + 60000;
    while ((this.isSpeaking || this.hasFloor) && Date.now() < deadline) {
      await sleep(50);
    }
  }

  toggle() {
    this.isEnabled = !this.isEnabled;
    if (!this.isEnabled) this.stop();
    return this.isEnabled;
  }

  welcomeGreeting() {
    // Unsolicited TTS removed — wait for « Navi » or mic + consent.
    return Promise.resolve();
  }

  authGreeting(_mode) {
    return Promise.resolve();
  }

  /**
   * Single entry for wake phrase or microphone tap.
   *
   * Asks for voice consent when preference is not `accepted`, persists the
   * answer, then calls `onAccepted` with the optional command seed.
   *
   * @param {{ seedUtterance?: string, onAccepted?: (seed: string) => (void|Promise<void>) }} opts
   * @returns {Promise<'accepted'|'declined'|'busy'|'cancelled'>}
   */
  async activateVoiceInteraction({ seedUtterance = '', onAccepted = null } = {}) {
    if (this._activationBusy || this._conversation?.active || this._mode === 'dictation') {
      logVoice(
        'activation',
        `busy hold=${this._activationBusy} convo=${!!this._conversation?.active} mode=${this._mode}`
      );
      return 'busy';
    }
    this._activationBusy = true;
    const seed = String(seedUtterance || '').trim();
    let holdingMic = false;

    try {
      logVoice('activation', `start consent=${normalizeConsent(getVoicePreferences().voiceConsent)} seed_len=${seed.length}`);
      const consent = normalizeConsent(getVoicePreferences().voiceConsent);

      if (needsConsentPrompt(consent)) {
        await this.beginGuidedMicSession();
        holdingMic = true;

        // Native STT first for consent — Voxtral batch can hang silently with no
        // logs and holds wake suppressed the whole time.
        let heard = await this.speakThenListen({
          // `say(...)` rather than the CONSENT_PROMPT constant: the constant is
          // the French source and stays exported for voiceConsent.check.js,
          // which asserts its wording. What reaches the synthesiser has to be
          // in the voice's language.
          say: say('voice.consent.prompt'),
          preferVoxtral: false,
          retries: 1,
          quietEmptyRetries: 1,
          emptyPrompt: say('voice.consent.retry'),
          silenceMs: SILENCE_MS,
        });
        logVoice(
          'activation',
          `consent_heard ok=${heard.ok} reason=${heard.reason || ''} len=${String(heard.text || '').length}`
        );
        if (!heard.ok && heard.reason === 'cancelled') return 'cancelled';

        let accepted =
          heard.ok && isAffirmativeConsent(heard.text) && !isNegativeConsent(heard.text);

        if (!accepted && heard.ok && !isNegativeConsent(heard.text)) {
          heard = await this.speakThenListen({
            say: say('voice.consent.retry'),
            preferVoxtral: false,
            retries: 0,
            quietEmptyRetries: 1,
            emptyPrompt: say('voice.yesOrNo'),
            silenceMs: SILENCE_MS,
          });
          if (!heard.ok && heard.reason === 'cancelled') return 'cancelled';
          accepted =
            heard.ok && isAffirmativeConsent(heard.text) && !isNegativeConsent(heard.text);
        }

        if (!accepted) {
          await saveVoicePreferences({ voiceConsent: CONSENT_DECLINED });
          await this.speak(say('voice.consent.declined'));
          logVoice('activation', 'declined');
          return 'declined';
        }
        await saveVoicePreferences({ voiceConsent: CONSENT_ACCEPTED });
        // Release consent hold before the accepted session owns the mic.
        this.endGuidedMicSession();
        holdingMic = false;
      }

      if (typeof onAccepted === 'function') {
        logVoice('activation', 'accepted → onAccepted');
        await onAccepted(seed);
      }
      logVoice('activation', 'done accepted');
      return 'accepted';
    } catch (err) {
      logVoice('activation', `error ${err?.message || err}`);
      return 'cancelled';
    } finally {
      if (holdingMic) this.endGuidedMicSession();
      this._activationBusy = false;
      // If nothing else owns the mic, restore wake (covers busy/error paths).
      if (
        this._wakeWanted &&
        !this._guidedMicHold &&
        !this._conversation?.active &&
        this._mode !== 'dictation' &&
        this._mode !== 'wake'
      ) {
        this._scheduleWakeResume();
      }
    }
  }

  getVoiceConsent() {
    return normalizeConsent(getVoicePreferences().voiceConsent);
  }

  async setVoiceConsent(value) {
    const next = normalizeConsent(value);
    await saveVoicePreferences({ voiceConsent: next });
    return next;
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
    return this.speak(say('voice.welcome'));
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
      if (asked?.granted) return true;
      logVoice('permission', 'speech=denied');
      this._lastListenFailure = 'permission_denied';
      return false;
    } catch (err) {
      console.warn('[voice] speech recognition permission error:', err?.message || err);
      this._lastListenFailure = 'permission_denied';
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
    if (this._wakeResumeTimer) clearTimeout(this._wakeResumeTimer);
    this._wakeResumeTimer = setTimeout(() => {
      this._wakeResumeTimer = null;
      if (this._wakeWanted && !this._mode && !this._conversation?.active) {
        this.startWakeWordListener(this._wakeCallback, {
          acceptDirectAuth: this._wakeAcceptDirectAuth,
          onUnavailable: this._onWakeUnavailable,
        }).then((ok) => {
          if (ok) {
            this._wakeResumeFailures = 0;
          } else {
            this._wakeResumeFailures += 1;
            if (this._wakeResumeFailures >= MAX_WAKE_RESUME_FAILURES) {
              logVoice('wake', 'resume_gave_up');
              this._onWakeUnavailable?.();
            }
          }
        });
      }
    }, WAKE_RESUME_MS);
  }

  /**
   * Hold wake listening while auth (or similar) runs speakThenListen turns.
   * Ref-counted so nested guides and stop() stay safe.
   */
  async beginGuidedMicSession() {
    this._guidedMicHold = (this._guidedMicHold || 0) + 1;
    if (this._guidedMicHold === 1) {
      this._suppressWakeResume = true;
      await this._pauseWakeEngines();
    }
  }

  endGuidedMicSession() {
    if (!this._guidedMicHold) return;
    this._guidedMicHold -= 1;
    if (this._guidedMicHold > 0) return;
    this._suppressWakeResume = false;
    if (this._wakeWanted && !this._conversation?.active) {
      this._scheduleWakeResume();
    }
  }

  _logWakeMiss(transcript) {
    const t = String(transcript || '').trim();
    if (!t) return;
    if (t.split(/\s+/).length > 6) return;
    const now = Date.now();
    if (this._wakeMissLog.text === t && now - this._wakeMissLog.at < 2000) return;
    this._wakeMissLog = { text: t, at: now };
    logVoice('wake miss', `transcript=${t.slice(0, 80)}`);
  }

  // ── Wake Word Listener ───────────────────

  async startWakeWordListener(onDetected, options = {}) {
    this._wakeCallback = onDetected || null;
    this._wakeWanted = true;
    if (typeof options.acceptDirectAuth === 'boolean') {
      this._wakeAcceptDirectAuth = options.acceptDirectAuth;
    }
    if (typeof options.onUnavailable === 'function') {
      this._onWakeUnavailable = options.onUnavailable;
    }
    const wakeOpts = { acceptDirectAuth: !!this._wakeAcceptDirectAuth };

    if (this._mode === 'dictation' || this._conversation?.active) return false;

    const wrap = (cmd, meta) => {
      this._mode = null;
      this._engine = null;
      const heard = String(meta?.transcript || cmd || '').trim();
      if (heard) logVoice('wake hit', `engine=${meta?.engine || 'unknown'} transcript=${heard.slice(0, 80)}`);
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
            if (!shouldTriggerWake(transcript, wakeOpts)) {
              this._logWakeMiss(transcript);
              return;
            }

            logVoice('wake hit', `engine=expo transcript=${String(transcript).trim().slice(0, 80)}`);
            const callback = this._wakeCallback;
            // Tear down wake BEFORE activation so dictation can own the mic, and
            // clear mode so activation is not blocked / wake is not "half live".
            this._teardownExpo();
            this._mode = null;
            this._engine = null;
            try {
              callback?.(commandFromWakeTranscript(transcript, wakeOpts), {
                transcript,
                engine: 'expo',
              });
            } catch (err) {
              logVoice('wake hit', `callback_error ${err?.message || err}`);
              if (this._wakeWanted) this._scheduleWakeResume();
            }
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
          lang: LANG(),
          interimResults: true,
          continuous: true,
          contextualStrings: WAKE_CONTEXTUAL_STRINGS,
        });
        this._mode = 'wake';
        this._engine = 'expo';
        this._wakeResumeFailures = 0;
        logVoice('wake start', 'engine=expo ok=true');
        await this._syncBackground();
        return true;
      } catch (err) {
        logVoice('wake start', `engine=expo ok=false err=${err?.message || err}`);
        this._teardownExpo();
      }
    }

    // 2) @react-native-voice/voice
    if (rnVoiceEngine.available) {
      const ok = await rnVoiceEngine.startWake(wrap, wakeOpts);
      if (ok) {
        this._engine = 'rn-voice';
        this._mode = 'wake';
        this._wakeResumeFailures = 0;
        logVoice('wake start', 'engine=rn-voice ok=true');
        await this._syncBackground();
        return true;
      }
      logVoice('wake start', 'engine=rn-voice ok=false');
    }

    // 3) Whisper only when models are already ready (avoid dead wake during download)
    if (whisperEngine.isReady) {
      const ok = await whisperEngine.startWake(wrap, wakeOpts);
      if (ok) {
        this._engine = 'whisper';
        this._mode = 'wake';
        this._wakeResumeFailures = 0;
        logVoice('wake start', 'engine=whisper ok=true');
        await this._syncBackground();
        return true;
      }
      logVoice('wake start', 'engine=whisper ok=false');
    }

    logVoice('wake start', 'engine=none ok=false');
    this._onWakeUnavailable?.();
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

  async isOnDeviceAvailable(lang = LANG()) {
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
      if (wasListening) this._voiceListenEnd();
      const trimmed = String(text || '').trim();
      if (!trimmed && session.heardSpeech) {
        logVoice('dictation end', 'reason=empty_after_speech');
      } else if (trimmed) {
        logVoice('dictation end', `reason=ok transcript_len=${trimmed.length}`);
      }
      onFinal?.(trimmed);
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
            onPartial?.(transcript);
            // End the turn immediately on « c'est tout » / « arrête » so the
            // user does not wait out the full silence window.
            const { kind } = classifyUtterance(transcript);
            if (kind === 'end_session' || kind === 'end_turn') {
              logVoice('dictation end', `reason=phrase_${kind}`);
              settle(session.transcript);
              return;
            }
            armSilence();
          }
          if (event?.isFinal && session.heardSpeech) {
            settle(session.transcript);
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
        if (!session.heardSpeech) {
          logVoice('dictation end', 'reason=no-speech transcript_len=0');
          settle('');
        }
      }, noSpeech);
      session.timer = setTimeout(() => {
        logVoice('dictation end', `reason=timeout transcript_len=${session.transcript.length}`);
        settle(session.transcript);
      }, hardCap);

      ExpoSpeechRecognitionModule.start({
        lang: LANG(),
        interimResults: true,
        continuous: false,
        contextualStrings: WAKE_CONTEXTUAL_STRINGS,
        addsPunctuation: !onDevice && !secret,
        requiresOnDeviceRecognition: !!onDevice,
        androidIntentOptions: {
          EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS: endpointSilence,
          EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS: Math.round(
            endpointSilence / 2
          ),
          EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS: 1500,
        },
      });
      this._mode = 'dictation';
      this._voiceListenStart();
      this._engine = 'expo';
      logVoice('dictation start', 'engine=expo permission=granted');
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
   * @returns {Promise<'delivered'|'cancelled'|'skipped'|'unavailable'|'error'>}
   *   `skipped` means it ran and heard nothing; `unavailable` means it never
   *   ran at all; `error` means the recording itself was fine but the upload
   *   or transcription failed (see `this._lastVoxtralError` for the reason:
   *   `not_configured` | `timeout` | `network` | `http_<status>`) — this is
   *   distinct from `skipped` so callers stop treating a dead backend the
   *   same as a silent room.
   */
  async _tryVoxtralDictation({
    finish,
    silenceMs,
    noSpeechTimeoutMs,
    dictationTimeoutMs,
    voxtralPurpose,
    voxtralBias,
  } = {}) {
    let control = null;
    let text = '';
    this._lastVoxtralError = null;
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

      const result = await voxtralDictate({
        control,
        purpose: voxtralPurpose || 'utterance',
        bias: voxtralBias,
        maxMs: Math.min(Number(dictationTimeoutMs) || DICTATION_TIMEOUT_MS, VOXTRAL_MAX_MS),
        silenceMs: Number(silenceMs) || VOXTRAL_SILENCE_MS,
        noSpeechMs: Number(noSpeechTimeoutMs) || NO_SPEECH_TIMEOUT_MS,
      });
      text = result.text;
      this._lastVoxtralError = result.error;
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
    if (this._lastVoxtralError) return 'error';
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
    voxtralPurpose,
    voxtralBias,
    silenceMs,
    noSpeechTimeoutMs,
    dictationTimeoutMs,
  } = {}) {
    if (this._mode === 'dictation') return false;
    this._lastListenFailure = null;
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

    const timing = { silenceMs, noSpeechTimeoutMs, dictationTimeoutMs };
    const voxtralOpts = { ...timing, voxtralPurpose, voxtralBias };

    const useVoxtral = preferVoxtral && !secret && !onDevice;

    // Voxtral batch for non-secret turns only — never password audio.
    if (useVoxtral) {
      // Batch has no "starting" event to wait for; the mic is live as soon as
      // the recorder is prepared, which is inside the call below.
      onStart?.();
      const outcome = await this._tryVoxtralDictation({ finish, ...voxtralOpts });
      if (outcome === 'delivered') {
        logVoice('dictation', `engine=voxtral purpose=${voxtralPurpose || 'utterance'}`);
        return true;
      }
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
        ...timing,
      });
      if (ok) return true;
    }

    if (rnVoiceEngine.available && !onDevice) {
      this._mode = 'dictation';
      this._voiceListenStart();
      this._engine = 'rn-voice';
      logVoice('dictation start', 'engine=rn-voice');
      const ok = await rnVoiceEngine.startDictation({
        onPartial,
        onFinal: (text) => finish(text, 'rn-voice'),
        onError: (code) => {
          this._mode = null;
          this._engine = null;
          this._lastListenFailure = code || 'start_failed';
          onError?.(code);
        },
        onStart,
        ...timing,
      });
      if (ok) return true;
      this._mode = null;
      this._engine = null;
    }

    // Last resort — Expo Go and anywhere else without a native recogniser.
    if (!secret && !onDevice) {
      onStart?.();
      const outcome = await this._tryVoxtralDictation({ finish, ...voxtralOpts });
      if (outcome === 'delivered') return true;
      if (outcome === 'cancelled' || outcome === 'skipped') return false;
      // A backend/network failure is not "nothing was said" — report it as
      // such instead of falling through to the misleading `unavailable`
      // ("install the dev build") message below.
      if (outcome === 'error') {
        const code = this._lastVoxtralError === 'not_configured' ? 'not_configured' : 'backend_unreachable';
        this._lastListenFailure = code;
        onError?.(code);
        return false;
      }
    }

    logVoice('dictation start', 'engine=none permission=denied_or_unavailable');
    this._lastListenFailure = 'unavailable';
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
    voxtralPurpose,
    voxtralBias,
    silenceMs,
    noSpeechTimeoutMs,
    dictationTimeoutMs,
  } = {}) {
    return new Promise((resolve) => {
      this.startDictation({
        onDevice,
        secret,
        preferVoxtral,
        voxtralPurpose,
        voxtralBias,
        silenceMs,
        noSpeechTimeoutMs,
        dictationTimeoutMs,
        onPartial: onPartial || undefined,
        onStart: onStart || undefined,
        onFinal: (text) => {
          const trimmed = String(text || '').trim();
          if (!trimmed && !this._lastListenFailure) {
            this._lastListenFailure = 'empty';
          }
          resolve(trimmed);
        },
        onError: (code) => {
          this._lastListenFailure = code || 'start_failed';
          resolve('');
        },
      }).then((started) => {
        if (!started) {
          if (!this._lastListenFailure) {
            this._lastListenFailure = 'unavailable';
          }
          resolve('');
        }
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
    voxtralPurpose,
    voxtralBias,
    onPartial = null,
    onStart = null,
    emptyPrompt = say('voice.empty'),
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
          voxtralPurpose,
          voxtralBias,
          silenceMs,
          noSpeechTimeoutMs,
          dictationTimeoutMs,
        });
        if (aborted()) return { text: '', ok: false, reason: 'cancelled' };
        if (heard) {
          this.clearListenFailure();
          return { text: heard, ok: true };
        }

        const failure = this._lastListenFailure;
        if (failure === 'unavailable' || failure === 'permission_denied') {
          return { text: '', ok: false, reason: failure };
        }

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
      deferHostPrompt: false,
      unavailableSpoken: false,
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
        await this.speak(say('voice.yes'));
      } else {
        this._conversation.deferHostPrompt = true;
      }
    } catch (err) {
      console.warn('[voice] conversation open failed:', err?.message || err);
    }
    if (!this._conversation.deferHostPrompt) {
      await this._waitUntilNotSpeaking();
      await sleep(POST_TTS_GRACE_MS);
    }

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
    let openingPromptDone = false;
    while (this._conversation?.active) {
      const conv = this._conversation;
      while (conv.paused && this._conversation?.active) {
        await sleep(150);
      }
      if (!this._conversation?.active) break;

      if (conv.deferHostPrompt && !openingPromptDone) {
        openingPromptDone = true;
        conv.deferHostPrompt = false;
        await this.speak(say('voice.yesWhat'));
        await sleep(POST_TTS_GRACE_MS);
      }

      const text = await this._listenOneTurn({
        onPartial: conv.onPartial || undefined,
        // Native STT first — Voxtral batch hung silently and never reached chat.
        preferVoxtral: false,
        silenceMs: SILENCE_MS,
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
        const failure = this._lastListenFailure;
        if (
          (failure === 'unavailable' || failure === 'permission_denied') &&
          !conv.unavailableSpoken
        ) {
          conv.unavailableSpoken = true;
          await this.speak(
            failure === 'permission_denied'
              ? "Navi a besoin du micro et de la reconnaissance vocale. Va dans les réglages de l'app."
              : "La dictée vocale nécessite l'application installée, pas Expo Go. Installe le build de développement."
          );
          await this.exitConversation({ resumeWake: true });
          break;
        }
        if (conv.skipEmpty || conv.paused) {
          conv.skipEmpty = false;
          continue;
        }
        emptyStreak += 1;
        if (emptyStreak >= CONVO_IDLE_EXITS) {
          // TOLD ONCE, THEN NEVER AGAIN.
          //
          // This used to say « Je repasse en veille. Dis "Hey Navi" quand tu as
          // besoin. » every single time the conversation went quiet. The
          // sentence is worth hearing the first time and is noise every time
          // after: it repeats an instruction the user has already followed at
          // least once to have got this far, and it lands at the exact moment
          // they have just failed to be understood — the worst moment to be
          // talked at.
          //
          // « Navi » rather than « Hey Navi » because the wake matcher accepts
          // the bare word (see WAKE_PHRASES), and it is one less syllable to
          // produce for someone whose speech is the effortful part.
          //
          // After the first time there is a haptic and nothing else. The user
          // knows what happened — they were not heard — and being told so again
          // in a full sentence adds nothing they did not already know.
          if (!getVoicePreferences().wakeHintSpoken) {
            await this.speak(say('voice.sleep'));
            saveVoicePreferences({ wakeHintSpoken: true });
          } else {
            await errorCue();
          }
          await this.exitConversation({ resumeWake: true });
          break;
        }
        continue;
      }

      emptyStreak = 0;
      this.clearListenFailure();
      logVoice('convo', `heard len=${text.length} text=${text.slice(0, 80)}`);

      // THREE KINDS, NOT TWO. This used to ask `isStopPhrase`, which answered
      // yes for « arrête », « arrête la vidéo » AND « cherche un hôtel, c'est
      // tout » alike — so a page instruction and a finished sentence both ended
      // the conversation, and the command was thrown away with it.
      const { kind, command } = classifyUtterance(text);

      if (kind === 'end_session') {
        // The French variants live on in phrases.js as the source (and are
        // asserted there); what gets spoken is the same line in the voice's
        // language. Picking the index here rather than inside `phrases` keeps
        // that module free of any knowledge of the translation layer.
        await this.speak(say(`voice.exit.${Math.floor(Math.random() * 4)}`));
        await this.exitConversation({ resumeWake: true });
        break;
      }

      // Bare « c'est tout » with nothing to send — user is done talking; leave
      // conversation so the mic does not keep spinning forever.
      if (kind === 'end_turn' && !command) {
        await this.speak(say('voice.ok'));
        await this.exitConversation({ resumeWake: true });
        break;
      }

      // « …, c'est tout » — send what they said (phrase stripped).
      const utterance = kind === 'end_turn' ? command : text;
      if (!utterance) continue;

      try {
        logVoice('convo', `dispatch len=${utterance.length}`);
        await conv.onUtterance(utterance);
      } catch (err) {
        console.warn('[voice] utterance handler failed:', err?.message || err);
        logVoice('convo', `dispatch_error ${err?.message || err}`);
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
