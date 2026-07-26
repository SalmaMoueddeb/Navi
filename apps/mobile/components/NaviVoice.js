import * as Speech from 'expo-speech';

// ── Navi Voice Service ─────────────────────
// Gère le Text-to-Speech de Navi
// Navi parle avec une voix française

const VOICE_CONFIG = {
  language: 'fr-FR',
  pitch: 1.1,      // légèrement aigu = plus friendly
  rate: 0.95,       // pas trop rapide
};

class NaviVoiceService {
  constructor() {
    this.isSpeaking = false;
    this.isEnabled = true;
    this.onSpeakStart = null;
    this.onSpeakEnd = null;
  }

  // ── Parler ───────────────────────────────
  async speak(text, options = {}) {
    if (!this.isEnabled) return;

    // Arrêter si déjà en train de parler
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

  // ── Activer / désactiver ─────────────────
  toggle() {
    this.isEnabled = !this.isEnabled;
    if (!this.isEnabled) this.stop();
    return this.isEnabled;
  }

  // ── Phrases contextuelles ────────────────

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
    // Nettoyer le texte pour le TTS (enlever les emojis et le markdown)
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
}

// Singleton
const naviVoice = new NaviVoiceService();
export default naviVoice;
