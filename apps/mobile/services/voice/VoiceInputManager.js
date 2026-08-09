/**
 * NAVI — Voice input manager (Phase 10 decomposition).
 *
 * Owns wake-word and STT entry points. Delegates to the NaviVoice singleton
 * so existing call sites keep working while responsibilities are split.
 */

import naviVoice from '@/components/NaviVoice';

export async function isOnDeviceAvailable() {
  return naviVoice.isOnDeviceAvailable();
}

export async function startWakeWordListener(onDetected, options = {}) {
  return naviVoice.startWakeWordListener(onDetected, options);
}

export function stopWakeWordListener() {
  return naviVoice.stopWakeWordListener?.() ?? naviVoice.stopWake?.();
}

export async function startDictation(options = {}) {
  return naviVoice.startDictation(options);
}

export function cancelDictation() {
  return naviVoice.cancelDictation?.();
}

export async function speakThenListen(options = {}) {
  return naviVoice.speakThenListen(options);
}

export async function activateVoiceInteraction(options = {}) {
  return naviVoice.activateVoiceInteraction(options);
}

export function getLastListenFailure() {
  return naviVoice.lastListenFailure;
}

export function clearListenFailure() {
  return naviVoice.clearListenFailure?.();
}

export function beginGuidedMicSession() {
  return naviVoice.beginGuidedMicSession?.();
}

export function endGuidedMicSession() {
  return naviVoice.endGuidedMicSession?.();
}

const VoiceInputManager = {
  isOnDeviceAvailable,
  startWakeWordListener,
  stopWakeWordListener,
  startDictation,
  cancelDictation,
  speakThenListen,
  activateVoiceInteraction,
  getLastListenFailure,
  clearListenFailure,
  beginGuidedMicSession,
  endGuidedMicSession,
};

export default VoiceInputManager;
