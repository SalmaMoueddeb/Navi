# Global Voice Consent Implementation Plan

> **For agentic workers:** Implement task-by-task. Steps use checkbox syntax.

**Goal:** Wake or mic tap activates a shared consent gate; accepted preference is persisted; 6s silence ends utterances; no unsolicited TTS.

**Architecture:** Persist `voiceConsent` in `voicePreferences`; `NaviVoice.activateVoiceInteraction()` is the single entry for wake/mic; surfaces call it instead of raw conversation/dictation; silence constants unify to 6000ms.

**Tech Stack:** React Native / Expo, AsyncStorage, Expo Speech Recognition, RN Voice, Voxtral batch STT.

## Global Constraints

- Consent states: `unknown` | `accepted` | `declined`
- Prompt: « Voulez-vous utiliser l'interaction vocale ? Dites oui ou non. »
- Trailing silence: **6000 ms** on all engines
- Password audio never to Voxtral/cloud
- Remove bare « écoute » from wake phrases
- No unsolicited welcome/auth greetings

---

### Task 1: Consent preference + gate + silence constants

**Files:** `services/voice/voicePreferences.js`, `services/voice/voiceConsent.js` (new), `components/NaviVoice.js`, `services/voice/rnVoiceEngine.js`, `services/voice/voxtralTranscribe.js`, `services/voice/phrases.js`

- Persist `voiceConsent`
- `activateVoiceInteraction({ seed, onAccepted })` ask/remember/proceed
- `SILENCE_MS = 6000` everywhere; drop bare `écoute` wake

### Task 2: Wire surfaces + mute greetings

**Files:** `NaviFloatingMic.js`, `app/_layout.js`, `NaviAuthScreen.js`, `NaviWelcomeScreen.js`, `NaviChatDock.js`, `app/(tabs)/_layout.js`, `VoiceSettingsPanel.js`

- Wake/mic → `activateVoiceInteraction`
- Auth field guide only after accepted consent (reuse global gate; remove duplicate consent if redundant)
- Mute `welcomeGreeting` / `authGreeting` auto-speak

### Task 3: Tests

**Files:** `services/__manual__/voiceConsent.check.js` (new), update wake/silence/auth checks

- Consent transitions, 6s constants, wake false positives, password no Voxtral
