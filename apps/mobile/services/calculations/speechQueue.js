/**
 * NAVI — whose turn it is to talk, and who is allowed to cut in.
 *
 * WHAT WAS BROKEN. `NaviVoice.speak()` begins with `await this.stop()`, so every
 * new utterance kills the one playing. Three independent speakers exist — the
 * chat reply, the agent's step narration, and the end-of-run summary — and on a
 * single fnac.com session they cut each other in sequence. The user's report was
 * "the assistant didn't finish what it should say", which is exactly what that
 * line does.
 *
 * It also caused the second failure. The conversation loop opens the microphone
 * once Navi is not speaking, and between two cut-off utterances Navi is briefly
 * not speaking — so the mic opened into Navi's own voice and transcribed
 * « voici ce que j'ai trouvé sur Fnac » as a user turn, which started a second
 * agent run. Both symptoms are one missing idea: a queue.
 *
 * THE RULE: Navi never interrupts Navi. The user always may.
 *
 * PURE. No timers, no audio, no React — `enqueue`/`begin`/`finish` are called by
 * `NaviVoice`, which owns the speaking. This file owns the ordering, and
 * `services/__manual__/speechQueue.check.js` can therefore assert it.
 */

/** Who asked for something to be said. Only `user` may interrupt. */
const SOURCE_NAVI = 'navi';
const SOURCE_USER = 'user';

/**
 * A queue this long means something is generating speech in a loop.
 *
 * Dropping the OLDEST rather than refusing the newest: the recent message is
 * the one that still describes the page in front of the user, and a backlog of
 * stale narration is worth less than the thing that just happened.
 */
const MAX_PENDING = 8;

function createSpeechQueue() {
  return { pending: [], speaking: null, seq: 0 };
}

function normalizeText(value) {
  return String(value == null ? '' : value)
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Add something to say.
 *
 * Returns `{queue, accepted, id, dropped}`. Nothing is spoken here — the caller
 * drains with `next()`.
 *
 * IDENTICAL TEXT IS COALESCED, because the same sentence arriving twice is
 * always a re-render or a retry, never someone wanting to hear it twice. That
 * includes the utterance currently being spoken.
 */
function enqueue(queue, text, { source = SOURCE_NAVI } = {}) {
  const state = queue || createSpeechQueue();
  const body = normalizeText(text);
  if (!body) return { queue: state, accepted: false, id: null, dropped: [] };

  const already =
    (state.speaking && state.speaking.text === body) ||
    state.pending.some((item) => item.text === body);
  if (already) return { queue: state, accepted: false, id: null, dropped: [] };

  const id = state.seq + 1;
  const pending = state.pending.concat([{ id, text: body, source }]);
  const dropped = [];
  while (pending.length > MAX_PENDING) dropped.push(pending.shift());

  return {
    queue: { ...state, seq: id, pending },
    accepted: true,
    id,
    dropped,
  };
}

/** The next thing to say, or null when the queue is empty or busy. */
function peek(queue) {
  const state = queue || createSpeechQueue();
  if (state.speaking) return null;
  return state.pending[0] || null;
}

/** Move the head of the queue into "being spoken". */
function begin(queue) {
  const state = queue || createSpeechQueue();
  if (state.speaking || !state.pending.length) {
    return { queue: state, item: state.speaking || null };
  }
  const [item, ...rest] = state.pending;
  return { queue: { ...state, speaking: item, pending: rest }, item };
}

/** The current utterance finished (or failed). */
function finish(queue) {
  const state = queue || createSpeechQueue();
  return { ...state, speaking: null };
}

/**
 * May this source cut off what is currently being spoken?
 *
 * The whole point of the file: `navi` may not, `user` may. A caller that wants
 * to add to the conversation enqueues; a caller that wants silence interrupts.
 */
function canInterrupt(source) {
  return source === SOURCE_USER;
}

/**
 * The user cut in (spoke, or pressed stop).
 *
 * EVERYTHING GOES, not just the current utterance. Someone who interrupts wants
 * the floor, and playing the next queued sentence at them would read as Navi
 * ignoring them — the exact opposite of what interrupting means.
 */
function interrupt(queue) {
  const state = queue || createSpeechQueue();
  return {
    queue: { ...state, speaking: null, pending: [] },
    cancelled: (state.speaking ? [state.speaking] : []).concat(state.pending),
  };
}

/**
 * Is Navi holding the floor?
 *
 * TRUE WHILE THE QUEUE STILL HAS ANYTHING IN IT, which is the correction that
 * closes the self-transcription. `isSpeaking` alone is false in the gap between
 * two utterances, and that gap is precisely when the microphone used to open.
 */
function hasFloor(queue) {
  const state = queue || createSpeechQueue();
  return !!state.speaking || state.pending.length > 0;
}

/** How many utterances are still owed, including the one in progress. */
function size(queue) {
  const state = queue || createSpeechQueue();
  return (state.speaking ? 1 : 0) + state.pending.length;
}

module.exports = {
  createSpeechQueue,
  enqueue,
  peek,
  begin,
  finish,
  interrupt,
  canInterrupt,
  hasFloor,
  size,
  SOURCE_NAVI,
  SOURCE_USER,
  MAX_PENDING,
};
