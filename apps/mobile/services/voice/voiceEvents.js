/**
 * NAVI — what the microphone is doing, broadcast to everyone who asks.
 *
 * THE BUG THIS EXISTS TO REMOVE. `naviVoice` exposed single callback SLOTS —
 * `onListenStart`, `onListenEnd`, `onSpeakStart`, `onSpeakEnd`, `onThinking`,
 * `onIdle`. Two components needed them: the status chip and the docked mic in
 * the tab bar. Each did the only thing possible with a slot:
 *
 *     const previous = { onListenEnd: naviVoice.onListenEnd, ... };
 *     naviVoice.onListenEnd = () => { previous.onListenEnd?.(); setStatus(...) };
 *     // on unmount:
 *     Object.assign(naviVoice, previous);   // ← restores a STALE snapshot
 *
 * Whichever component unmounts last writes back the handlers as they were when
 * IT mounted, silently detaching the other's. The surviving component is never
 * told anything again and freezes on its last known state — which, if you were
 * mid-sentence, is « J'écoute ». Saying "stop" changed the voice engine's state
 * perfectly; nothing was listening for the change.
 *
 * It is intermittent by construction: it depends on mount/unmount order, so it
 * appears when you switch tabs and survives any amount of fixing to the state
 * logic itself. That is why the slots go rather than the symptom.
 *
 * A SET, NOT AN ARRAY, and no ordering guarantees: subscribers are independent
 * views of one fact. If two ever need to run in a particular order, that is a
 * different problem and this is not the place to solve it.
 */

/** The four states any subscriber may be told about. */
const VOICE_STATES = ['idle', 'listening', 'thinking', 'speaking'];

const listeners = new Set();

/** Last state emitted, so a subscriber that mounts late is not left blank. */
let current = 'idle';

/**
 * Listen for microphone state.
 *
 * @param {(state: 'idle'|'listening'|'thinking'|'speaking') => void} listener
 * @returns {() => void} unsubscribe
 */
function subscribeVoice(listener) {
  if (typeof listener !== 'function') return () => {};
  listeners.add(listener);

  // Told immediately. A mic that mounts during a listening session must not
  // draw itself idle until the next transition — which might be the end of the
  // session, i.e. never.
  try {
    listener(current);
  } catch {
    // A subscriber that throws on its first call must not prevent it
    // subscribing; it will be given the next state like everybody else.
  }

  return () => {
    listeners.delete(listener);
  };
}

/**
 * Announce a state change.
 *
 * Ignores repeats: the voice engine calls its transitions from several paths
 * (`stop`, `cancelDictation`, the conversation loop's exit), and more than one
 * of them can fire for a single user action. Subscribers re-render, so telling
 * them the same thing twice is work for nothing.
 */
function emitVoice(state) {
  if (!VOICE_STATES.includes(state)) return;
  if (state === current) return;
  current = state;

  listeners.forEach((listener) => {
    try {
      listener(state);
    } catch {
      // One bad subscriber must not stop the others being told — the whole
      // point of this file is that one component cannot silence another.
    }
  });
}

/** The state right now, for a caller that cannot subscribe. */
function currentVoiceState() {
  return current;
}

/** Tests only. */
function resetVoiceEvents() {
  listeners.clear();
  current = 'idle';
}

module.exports = {
  subscribeVoice,
  emitVoice,
  currentVoiceState,
  resetVoiceEvents,
  VOICE_STATES,
};
