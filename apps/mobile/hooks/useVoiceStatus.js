/**
 * NAVI — one answer to "what is the microphone doing".
 *
 * WHY IT IS A HOOK AND NOT A COPY. Two surfaces show voice state: the docked
 * mic in the tab bar (visible on every screen) and the status chip. If they
 * subscribe separately they drift — the mic pulses while the chip says idle,
 * and the user has two contradictory answers to the one question they were
 * asking. One subscription, one state, both render it.
 *
 * EVENTS, NOT POLLING. `naviVoice.isListening` is a getter; the previous
 * implementation read it on a 250ms timer, which lagged a quarter of a second
 * behind the thing it described and woke the app four times a second all
 * session.
 */

import { useEffect, useState } from 'react';

import naviVoice from '@/components/NaviVoice';

/**
 * @returns {'idle'|'listening'|'thinking'|'speaking'}
 */
export function useVoiceStatus() {
  const [status, setStatus] = useState('idle');

  useEffect(() => {
    // Chained rather than replaced: `NaviVoice` hands these callbacks to
    // whoever asks, and several places already do. Overwriting them would
    // silently switch off somebody else's.
    const previous = {
      onSpeakStart: naviVoice.onSpeakStart,
      onSpeakEnd: naviVoice.onSpeakEnd,
      onListenStart: naviVoice.onListenStart,
      onListenEnd: naviVoice.onListenEnd,
      onThinking: naviVoice.onThinking,
      onIdle: naviVoice.onIdle,
    };

    naviVoice.onSpeakStart = () => {
      previous.onSpeakStart?.();
      setStatus('speaking');
    };
    naviVoice.onSpeakEnd = () => {
      previous.onSpeakEnd?.();
      if (naviVoice.isListening) setStatus('listening');
      else if (naviVoice.inConversation) setStatus('thinking');
      else setStatus('idle');
    };
    naviVoice.onListenStart = () => {
      previous.onListenStart?.();
      setStatus('listening');
    };
    naviVoice.onListenEnd = () => {
      previous.onListenEnd?.();
      // Still in a conversation → brief "thinking" before the next turn.
      // Session ended (stop / idle exit) → standby, never leave J'écoute up.
      if (naviVoice.isSpeaking) setStatus('speaking');
      else if (naviVoice.inConversation) setStatus('thinking');
      else setStatus('idle');
    };
    naviVoice.onThinking = () => {
      previous.onThinking?.();
      setStatus('thinking');
    };
    naviVoice.onIdle = () => {
      previous.onIdle?.();
      setStatus('idle');
    };

    return () => {
      Object.assign(naviVoice, previous);
    };
  }, []);

  return status;
}

export default useVoiceStatus;
