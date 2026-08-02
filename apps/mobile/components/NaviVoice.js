/**
 * NAVI — the voice, in both directions.
 *
 * SPEAKING was already here. LISTENING was not: `startWakeWordListener` heard
 * "Hey Navi" and handed the wake phrase itself to the caller as if it were a
 * command, and the floating mic's tap handler set a red dot for five seconds and
 * transcribed nothing at all. Every spoken instruction in this app — "va sur
 * med.tn", "montre-moi les dentistes" — was being thrown away at the microphone.
 *
 * ONE RECOGNISER, TWO MODES. `expo-speech-recognition` wraps a single native
 * recogniser; starting a session while another is live either fails or silently
 * replaces it. So the wake-word listener and dictation are not two objects that
 * happen to share a module, they are two modes of one, and `_mode` is what makes
 * "am I already recording?" a question with an answer.
 *
 *   'wake'       continuous, low value, listening for a name.
 *   'dictation'  one utterance, the thing the user actually wants understood.
 *
 * WHY SPEAKING SUPPRESSES HEARING. Navi's own replies come out of the speaker
 * the microphone is listening to, and Navi's replies contain the word "Navi".
 * Without `_isSpeaking` gating the wake handler, the assistant wakes itself up,
 * repeatedly, in a loop the user cannot interrupt because it is talking.
 *
 * EXPO GO. The native module is absent there, and every entry point below
 * degrades to a documented no-op that returns false rather than throwing — the
 * app has to stay usable on a build that cannot listen.
 */

import * as Speech from 'expo-speech';

import { markdownToSpeech } from '@/services/calculations/markdown';

// Safe require for Expo Go
let ExpoSpeechRecognitionModule = null;
try {
  ExpoSpeechRecognitionModule = require('expo-speech-recognition').ExpoSpeechRecognitionModule;
} catch {
  console.warn('Native Speech Recognition module not available in Expo Go.');
}

const VOICE_CONFIG = {
  language: 'fr-FR',
  pitch: 1.1,      // friendly pitch
  rate: 0.95,       // natural pace
};

const LANG = 'fr-FR';

// How long a dictation may run before it is finalised with whatever was heard.
// Android's recogniser sometimes never emits `isFinal` when the user trails off
// mid-sentence, and a mic that stays red forever is worse than a partial
// transcript the user can see and correct.
const DICTATION_TIMEOUT_MS = 12000;

// After the last partial, how long of a silence ends the utterance. Deliberately
// generous: these users often pause mid-sentence, and cutting them off at 800ms
// turns "va sur med point t n… euh… et cherche un dentiste" into two commands.
const SILENCE_MS = 1800;

/** Wake phrases, accent- and case-insensitive once normalised. */
const WAKE_PHRASES = ['hey navi', 'ok navi', 'salut navi', 'navi'];

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    // Accents stripped so the wake phrase matches however the recogniser chose
    // to spell it: NFD splits "é" into "e" + a combining mark, and the class
    // below is the combining-marks block (U+0300–U+036F).
    .replace(/[̀-ͯ]/g, '')
    .trim();
}

/**
 * Strip the wake phrase off the front of a transcript.
 *
 * "hey navi va sur med.tn" is one utterance, and the half that matters is the
 * half after the name. Returning the whole thing is what made the old wake
 * handler pass "hey navi" to the chat as a message.
 */
function stripWakePhrase(transcript) {
  let rest = String(transcript || '').trim();
  const normalized = normalize(rest);
  for (const phrase of WAKE_PHRASES) {
    if (normalized.startsWith(phrase)) {
      rest = rest.slice(phrase.length);
      break;
    }
  }
  return rest.replace(/^[\s,.!?:;]+/, '').trim();
}

class NaviVoiceService {
  constructor() {
    this.isSpeaking = false;
    this.isEnabled = true;
    this.onSpeakStart = null;
    this.onSpeakEnd = null;

    // --- recogniser state ---
    this._mode = null;            // null | 'wake' | 'dictation'
    this._subscriptions = [];
    this._wakeCallback = null;
    // Set while a wake session was interrupted by dictation, so it can be
    // brought back afterwards without the caller having to re-register.
    this._wakeWanted = false;
    this._dictation = null;
  }

  get isAvailable() {
    return !!ExpoSpeechRecognitionModule;
  }

  get isListening() {
    return this._mode === 'dictation';
  }

  // ── Parler (TTS Core) ────────────────────
  async speak(text, options = {}) {
    if (!this.isEnabled || !text) return;
    await this.stop();

    this.isSpeaking = true;
    this.onSpeakStart?.();

    return new Promise((resolve) => {
      const finish = () => {
        this.isSpeaking = false;
        this.onSpeakEnd?.();
        resolve();
      };

      Speech.speak(text, {
        ...VOICE_CONFIG,
        ...options,
        onStart: () => {
          this.isSpeaking = true;
          this.onSpeakStart?.();
        },
        onDone: finish,
        onError: finish,
        onStopped: finish,
      });
    });
  }

  // ── Arrêter ──────────────────────────────
  async stop() {
    if (this.isSpeaking) {
      await Speech.stop();
      this.isSpeaking = false;
      this.onSpeakEnd?.();
    }
  }

  // ── Activer / Désactiver ─────────────────
  toggle() {
    this.isEnabled = !this.isEnabled;
    if (!this.isEnabled) this.stop();
    return this.isEnabled;
  }

  // ── Contextual Helpers (Used by Screens) ─

  welcomeGreeting() {
    return this.speak("Salut ! Moi c'est Navi, ton assistant personnel. Je suis là pour t'aider à naviguer sur le web. Appuie sur C'est parti pour commencer !");
  }

  authGreeting(mode) {
    if (mode === 'login') {
      return this.speak("Content de te revoir ! Entre ton email et ton mot de passe pour te connecter.");
    }
    return this.speak("Bienvenue ! Crée ton compte en remplissant les champs. Je te guide pas à pas.");
  }

  authFieldFocus(field) {
    const prompts = {
      name: "Entre ton prénom.",
      email: "Maintenant, tape ton adresse email.",
      password: "Super ! Choisis un mot de passe sécurisé. Je ne regarde pas, promis !",
    };
    return this.speak(prompts[field] || '');
  }

  authSuccess() {
    return this.speak("Parfait ! Bienvenue dans l'aventure Navi !");
  }

  /**
   * Read a chat reply aloud.
   *
   * The cleaning used to be `.replace(/[*_#`]/g, '')`, which left
   * `[Dr Ben Ali](https://med.tn/x)` to be read as brackets, parentheses and a
   * URL spelled out one character at a time. `markdownToSpeech` parses the reply
   * properly and shapes it for prosody — see `calculations/markdown.js`.
   */
  chatResponse(text) {
    const spoken = markdownToSpeech(text);
    if (!spoken) return Promise.resolve();
    return this.speak(spoken);
  }

  readScreen(text) {
    return this.speak(text);
  }

  // ── Recogniser plumbing ──────────────────

  _clearSubscriptions() {
    for (const subscription of this._subscriptions.splice(0)) {
      try {
        subscription.remove();
      } catch {
        // Already removed by a native teardown. Nothing to do.
      }
    }
  }

  /** Stop whatever session is running and forget its handlers. */
  _teardown() {
    this._clearSubscriptions();
    if (this._dictation?.timer) clearTimeout(this._dictation.timer);
    if (this._dictation?.silence) clearTimeout(this._dictation.silence);
    this._dictation = null;
    if (ExpoSpeechRecognitionModule && this._mode) {
      try {
        ExpoSpeechRecognitionModule.abort();
      } catch {
        // Aborting a session that already ended is not an error worth surfacing.
      }
    }
    this._mode = null;
  }

  async _ensurePermission() {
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

  // ── Wake Word Listener ───────────────────

  /**
   * Listen continuously for the assistant's name.
   *
   * `onDetected` is called with whatever the user said AFTER the wake phrase —
   * empty when they only said the name. The old version passed the raw
   * transcript, so "hey navi" itself was handed to the caller as a command.
   */
  async startWakeWordListener(onDetected) {
    this._wakeCallback = onDetected || null;
    this._wakeWanted = true;

    if (!ExpoSpeechRecognitionModule) {
      console.log('Expo Go mode: Wake-word recognition disabled (requires Development Build).');
      return false;
    }

    // Dictation outranks the wake word: the user is already talking to Navi and
    // interrupting that to listen for its name would lose the utterance.
    if (this._mode === 'dictation') return false;

    if (!(await this._ensurePermission())) return false;

    this._teardown();

    try {
      this._subscriptions.push(
        ExpoSpeechRecognitionModule.addListener('result', (event) => {
          // Navi's own voice reaches this microphone, and Navi says "Navi".
          // Without this the assistant wakes itself in a loop.
          if (this.isSpeaking) return;

          const transcript = event?.results?.[0]?.transcript || '';
          const normalized = normalize(transcript);
          if (!WAKE_PHRASES.some((phrase) => normalized.includes(phrase))) return;

          const callback = this._wakeCallback;
          this._teardown();
          callback?.(stripWakePhrase(transcript), { transcript });
        })
      );

      // A continuous session dies on its own for reasons the caller cannot see:
      // an app backgrounded, a recogniser timeout, another app taking the mic.
      // Restarting keeps "Hey Navi" working for the whole session rather than
      // until the first hiccup.
      this._subscriptions.push(
        ExpoSpeechRecognitionModule.addListener('end', () => {
          if (this._mode !== 'wake' || !this._wakeWanted) return;
          this._mode = null;
          setTimeout(() => {
            if (this._wakeWanted && !this._mode) this.startWakeWordListener(this._wakeCallback);
          }, 600);
        })
      );

      this._subscriptions.push(
        ExpoSpeechRecognitionModule.addListener('error', (event) => {
          // 'no-speech' is the normal outcome of a quiet room, not a fault.
          if (event?.error && event.error !== 'no-speech') {
            console.warn('Wake-word recognition error:', event.error);
          }
        })
      );

      ExpoSpeechRecognitionModule.start({
        lang: LANG,
        interimResults: true,
        continuous: true,
        // Biases the recogniser toward the one word it exists to hear.
        contextualStrings: ['Navi', 'Hey Navi'],
      });
      this._mode = 'wake';
      return true;
    } catch (err) {
      console.warn('Speech recognition error:', err?.message || err);
      this._teardown();
      return false;
    }
  }

  stopWakeWordListener() {
    this._wakeWanted = false;
    this._wakeCallback = null;
    if (this._mode === 'wake') this._teardown();
  }

  // ── Dictation ────────────────────────────

  /**
   * Capture one spoken command and hand back the text.
   *
   * THIS IS THE FUNCTION THE APP WAS MISSING. Everything voice-driven —
   * "va sur med.tn", answering an agent's question, filling the chat composer —
   * is this call plus a callback.
   *
   * `onPartial` fires as the recogniser refines its guess, so the mic can show
   * the user what it is hearing WHILE they speak. That feedback is not a nicety
   * here: without it a failed transcription is indistinguishable from a failed
   * microphone, and the user's only recourse is to say the whole thing again.
   *
   * `onFinal` fires exactly once, with the best transcript — including on the
   * timeout and silence paths, where the recogniser never declared itself
   * finished. It is called with an empty string when nothing was heard, so a
   * caller can tell "said nothing" from "still going".
   */
  async startDictation({ onPartial, onFinal, onError } = {}) {
    if (!ExpoSpeechRecognitionModule) {
      onError?.('unavailable');
      return false;
    }

    if (this._mode === 'dictation') return false;

    if (!(await this._ensurePermission())) {
      onError?.('permission_denied');
      return false;
    }

    // Navi must not transcribe itself.
    await this.stop();

    const resumeWake = this._wakeWanted;
    this._teardown();

    const session = {
      transcript: '',
      settled: false,
      timer: null,
      silence: null,
      resumeWake,
    };
    this._dictation = session;

    // Stored on the session as well as closed over, so `stopDictation` can
    // deliver the transcript itself when the native `stop()` throws and no
    // `result` or `end` event is ever going to arrive.
    const settle = (text) => {
      if (session.settled) return;
      session.settled = true;
      if (session.timer) clearTimeout(session.timer);
      if (session.silence) clearTimeout(session.silence);
      this._clearSubscriptions();
      this._dictation = null;
      this._mode = null;
      onFinal?.(String(text || '').trim());
      // Put the wake word back, so the next "Hey Navi" still works without the
      // host screen having to re-register it after every command.
      if (session.resumeWake && this._wakeWanted) {
        setTimeout(() => this.startWakeWordListener(this._wakeCallback), 400);
      }
    };
    session.settle = settle;

    const armSilence = () => {
      if (session.silence) clearTimeout(session.silence);
      session.silence = setTimeout(() => {
        // The user stopped talking but the recogniser has not said so. Ask it to
        // finalise; if it answers, `result` settles us, and if it does not, the
        // overall timeout will.
        try {
          ExpoSpeechRecognitionModule.stop();
        } catch {
          settle(session.transcript);
        }
      }, SILENCE_MS);
    };

    try {
      this._subscriptions.push(
        ExpoSpeechRecognitionModule.addListener('result', (event) => {
          const transcript = event?.results?.[0]?.transcript || '';
          if (transcript) session.transcript = transcript;

          if (event?.isFinal) {
            settle(session.transcript);
            return;
          }

          onPartial?.(transcript);
          armSilence();
        })
      );

      this._subscriptions.push(
        ExpoSpeechRecognitionModule.addListener('end', () => {
          // Android in particular ends without ever flagging a final result.
          // Whatever was heard is still the user's command.
          settle(session.transcript);
        })
      );

      this._subscriptions.push(
        ExpoSpeechRecognitionModule.addListener('error', (event) => {
          const code = event?.error || 'unknown';
          // Silence is an outcome, not a failure: settle with nothing and let
          // the caller decide what to say about it.
          if (code === 'no-speech' || code === 'aborted') {
            settle(session.transcript);
            return;
          }
          onError?.(code);
          settle(session.transcript);
        })
      );

      session.timer = setTimeout(() => settle(session.transcript), DICTATION_TIMEOUT_MS);

      ExpoSpeechRecognitionModule.start({
        lang: LANG,
        // Required for `onPartial`, and on iOS 17 and below it is the only way
        // to see anything at all before the session ends.
        interimResults: true,
        // One utterance. `continuous` here would mean the mic never stops on its
        // own and every command needs a second tap to end it.
        continuous: false,
        addsPunctuation: true,
      });
      this._mode = 'dictation';
      armSilence();
      return true;
    } catch (err) {
      console.warn('Dictation error:', err?.message || err);
      onError?.('start_failed');
      settle('');
      return false;
    }
  }

  /** Finish the current dictation and deliver what was heard. */
  stopDictation() {
    if (this._mode !== 'dictation') return;
    const session = this._dictation;
    try {
      // `stop` asks for a final result; `abort` would throw the utterance away.
      // The `result`/`end` listeners deliver it — this call does not.
      ExpoSpeechRecognitionModule?.stop();
    } catch {
      // No event is coming. Deliver what was heard before tearing the listeners
      // down, or the user's command is lost with no indication that it was.
      session?.settle?.(session.transcript || '');
      this._teardown();
    }
  }

  /** Throw away the current dictation without delivering anything. */
  cancelDictation() {
    if (this._mode !== 'dictation') return;
    const session = this._dictation;
    if (session) session.settled = true;
    const resumeWake = session?.resumeWake && this._wakeWanted;
    this._teardown();
    if (resumeWake) setTimeout(() => this.startWakeWordListener(this._wakeCallback), 400);
  }
}

// Default export singleton
const naviVoice = new NaviVoiceService();
export default naviVoice;
export { stripWakePhrase, WAKE_PHRASES };
