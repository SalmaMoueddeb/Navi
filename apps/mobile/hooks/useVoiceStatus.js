/**
 * NAVI — one answer to "what is the microphone doing".
 *
 * WHY IT IS A HOOK AND NOT A COPY. Two surfaces show voice state: the docked
 * mic in the tab bar (on every screen) and the status chip. When they each
 * subscribed separately they drifted — and worse, they shared one callback slot
 * on the `naviVoice` singleton, so whichever unmounted last silently detached
 * the other's handler. The survivor froze on its last known state, which is how
 * « J'écoute » stayed up after "stop".
 *
 * Now there is one subscription mechanism (`services/voice/voiceEvents`), one
 * state, and unsubscribing removes only your own listener. Both surfaces call
 * this hook; neither reimplements it.
 */

import { useEffect, useState } from 'react';

import { currentVoiceState, subscribeVoice } from '@/services/voice/voiceEvents';

/**
 * @returns {'idle'|'listening'|'thinking'|'speaking'}
 */
export function useVoiceStatus() {
  // Seeded from the bus rather than from `'idle'`: a mic mounting during a
  // listening session must not draw itself asleep until the next transition,
  // which might be the end of the session.
  const [status, setStatus] = useState(currentVoiceState);

  useEffect(() => subscribeVoice(setStatus), []);

  return status;
}

export default useVoiceStatus;
