import * as Speech from 'expo-speech';

// Safe require for Expo Go
let ExpoSpeechRecognitionModule = null;
try {
  ExpoSpeechRecognitionModule = require('expo-speech-recognition').ExpoSpeechRecognitionModule;
} catch (e) {
  console.warn("Native Speech Recognition module not available in Expo Go.");
}

const VOICE_CONFIG = {
  language: 'fr-FR',
  pitch: 1.1,      // friendly pitch
  rate: 0.95,       // natural pace
};

class NaviVoiceService {
  constructor() {
    this.isSpeaking = false;
    this.isEnabled = true;
    this.subscription = null;
    this.onSpeakStart = null;
    this.onSpeakEnd = null;
  }

  // ── Parler (TTS Core) ────────────────────
  async speak(text, options = {}) {
    if (!this.isEnabled || !text) return;
    await this.stop();

    this.isSpeaking = true;
    this.onSpeakStart?.();

    return new Promise((resolve) => {
      Speech.speak(text, {
        ...VOICE_CONFIG,
        ...options,
        onStart: () => {
          this.isSpeaking = true;
          this.onSpeakStart?.();
        },
        onDone: () => {
          this.isSpeaking = false;
          this.onSpeakEnd?.();
          resolve();
        },
        onError: () => {
          this.isSpeaking = false;
          this.onSpeakEnd?.();
          resolve();
        },
        onStopped: () => {
          this.isSpeaking = false;
          this.onSpeakEnd?.();
          resolve();
        },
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

  chatResponse(text) {
    const cleaned = text
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
      .replace(/[*_#`]/g, '')
      .replace(/\n+/g, '. ')
      .trim();
    return this.speak(cleaned);
  }

  readScreen(text) {
    return this.speak(text);
  }

  // ── Wake Word Listener ───────────────────
  async startWakeWordListener(onDetected) {
    if (!ExpoSpeechRecognitionModule) {
      console.log("Expo Go mode: Wake-word recognition disabled (requires Development Build).");
      return;
    }

    try {
      const result = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!result.granted) return;

      this.subscription?.remove();
      this.subscription = ExpoSpeechRecognitionModule.addListener("result", (event) => {
        const transcript = event.results[0]?.transcript?.toLowerCase() || "";
        if (transcript.includes("hey navi") || transcript.includes("navi")) {
          this.stopWakeWordListener();
          onDetected?.(transcript);
        }
      });

      ExpoSpeechRecognitionModule.start({
        lang: "fr-FR",
        interimResults: true,
        continuous: true,
      });
    } catch (err) {
      console.warn("Speech recognition error:", err);
    }
  }

  stopWakeWordListener() {
    this.subscription?.remove();
    if (ExpoSpeechRecognitionModule) {
      try {
        ExpoSpeechRecognitionModule.stop();
      } catch (e) {}
    }
  }
}

// Default export singleton
const naviVoice = new NaviVoiceService();
export default naviVoice;