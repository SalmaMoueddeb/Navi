/**
 * NAVI — Voice output manager (Phase 10 decomposition).
 *
 * Owns TTS and conversation-loop speech. Delegates to the NaviVoice singleton.
 */

import naviVoice from '@/components/NaviVoice';

export async function speak(text, options = {}) {
  return naviVoice.speak(text, options);
}

export async function stop() {
  return naviVoice.stop();
}

export async function chatResponse(text, options = {}) {
  return naviVoice.chatResponse?.(text, options) ?? naviVoice.speak(text, options);
}

export async function speakAside(text, options = {}) {
  return naviVoice.speakAside?.(text, options) ?? naviVoice.speak(text, options);
}

export async function exitConversation(options = {}) {
  return naviVoice.exitConversation?.(options);
}

export function isSpeaking() {
  return !!naviVoice.isSpeaking;
}

export function inConversation() {
  return !!naviVoice.inConversation;
}

export function isListening() {
  return !!naviVoice.isListening;
}

const VoiceOutputManager = {
  speak,
  stop,
  chatResponse,
  speakAside,
  exitConversation,
  isSpeaking,
  inConversation,
  isListening,
};

export default VoiceOutputManager;
