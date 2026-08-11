/**
 * Voice stack diagnostics — used by Account settings and startup banners.
 */

import Constants from 'expo-constants';
import { Platform } from 'react-native';

import naviVoice from '@/components/NaviVoice';
import rnVoiceEngine from '@/services/voice/rnVoiceEngine';
import { isVoxtralRecordingAvailable } from '@/services/voice/voxtralTranscribe';
import { getVoiceLocale } from '@/services/voice/voiceLocale';

let ExpoSpeechRecognitionModule = null;
try {
  ExpoSpeechRecognitionModule = require('expo-speech-recognition').ExpoSpeechRecognitionModule;
} catch {
  ExpoSpeechRecognitionModule = null;
}

let Audio = null;
try {
  Audio = require('expo-av').Audio;
} catch {
  Audio = null;
}

export function isExpoGo() {
  return Constants.appOwnership === 'expo';
}

export function hasExpoSpeechModule() {
  return !!ExpoSpeechRecognitionModule;
}

export async function getSpeechPermissionStatus() {
  if (!ExpoSpeechRecognitionModule) return { granted: false, canAskAgain: false, missing: true };
  try {
    const status = await ExpoSpeechRecognitionModule.getPermissionsAsync();
    return {
      granted: !!status?.granted,
      canAskAgain: status?.canAskAgain !== false,
      missing: false,
    };
  } catch {
    return { granted: false, canAskAgain: false, missing: true };
  }
}

export async function getMicrophonePermissionStatus() {
  if (!Audio) return { granted: false, missing: true };
  try {
    const status = await Audio.getPermissionsAsync();
    return { granted: !!status?.granted, missing: false };
  } catch {
    return { granted: false, missing: true };
  }
}

export async function collectVoiceDiagnostics() {
  const [speechPerm, micPerm, onDeviceFr, rnSpeech] = await Promise.all([
    getSpeechPermissionStatus(),
    getMicrophonePermissionStatus(),
    naviVoice.isOnDeviceAvailable?.(getVoiceLocale()).catch(() => false),
    rnVoiceEngine.isSpeechAvailable?.().catch(() => false),
  ]);

  return {
    platform: Platform.OS,
    buildType: Constants.appOwnership || 'unknown',
    isExpoGo: isExpoGo(),
    isAvailable: naviVoice.isAvailable,
    activeEngine: naviVoice.activeEngine,
    expoSpeechModule: hasExpoSpeechModule(),
    rnVoiceModule: rnVoiceEngine.available,
    rnSpeechAvailable: !!rnSpeech,
    voxtralRecording: isVoxtralRecordingAvailable(),
    speechPermission: speechPerm,
    microphonePermission: micPerm,
    onDeviceFr: !!onDeviceFr,
    inConversation: naviVoice.inConversation,
    isListening: naviVoice.isListening,
  };
}

export function formatDiagnosticsSummary(d) {
  const lines = [
    `Build: ${d.buildType}${d.isExpoGo ? ' (Expo Go — STT natif indisponible)' : ''}`,
    `STT dispo: ${d.isAvailable ? 'oui' : 'non'}`,
    `Expo speech: ${d.expoSpeechModule ? 'oui' : 'non'}`,
    `RN Voice: ${d.rnVoiceModule ? (d.rnSpeechAvailable ? 'oui' : 'module sans service') : 'non'}`,
    `Voxtral: ${d.voxtralRecording ? 'oui' : 'non'}`,
    `Permission micro: ${d.microphonePermission.granted ? 'accordée' : 'refusée'}`,
    `Permission reconnaissance: ${d.speechPermission.granted ? 'accordée' : 'refusée'}`,
    `Français on-device: ${d.onDeviceFr ? 'oui' : 'non'}`,
  ];
  return lines.join('\n');
}
