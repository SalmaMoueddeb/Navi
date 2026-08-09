/**
 * NAVI — Navi never interrupts Navi, and never talks into its own microphone.
 *
 * Both failures in the fnac.com session came from the same missing idea. The
 * chat reply, the agent narration and the end-of-run summary each called
 * `speak()`, which starts with `await this.stop()` — so each one killed the one
 * before it ("the assistant didn't finish what it should say"), and the gap
 * between two cut-off utterances is when the conversation loop opened the mic
 * and transcribed « voici ce que j'ai trouvé sur Fnac » as a user turn.
 *
 * Run: node services/__manual__/speechQueue.check.js
 */

const assert = require('assert');
const {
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
} = require('../calculations/speechQueue');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

/** Say everything currently queued, in order, and report what was heard. */
function drain(queue) {
  const heard = [];
  let state = queue;
  for (let guard = 0; guard < 50; guard += 1) {
    const started = begin(state);
    if (!started.item) break;
    heard.push(started.item.text);
    state = finish(started.queue);
  }
  return { queue: state, heard };
}

console.log('speechQueue');

// --- the session that produced this ------------------------------------------

check('THE fnac RUN: three speakers are all heard, in order', () => {
  // Chat reply, then the agent's narration, then the summary. Before the queue,
  // each of these cancelled the previous one and the user heard three fragments.
  let q = createSpeechQueue();
  q = enqueue(q, 'Voici ce que j’ai trouvé sur Fnac.').queue;
  q = enqueue(q, 'Je tape « PC gamer ».').queue;
  q = enqueue(q, 'C’est fait. J’ai terminé sur fnac.com.').queue;

  const { heard } = drain(q);
  assert.deepStrictEqual(heard, [
    'Voici ce que j’ai trouvé sur Fnac.',
    'Je tape « PC gamer ».',
    'C’est fait. J’ai terminé sur fnac.com.',
  ]);
});

check('Navi may not interrupt Navi; the user may', () => {
  assert.strictEqual(canInterrupt(SOURCE_NAVI), false);
  assert.strictEqual(canInterrupt(SOURCE_USER), true);
});

// --- the microphone gate ------------------------------------------------------

check('THE SELF-TRANSCRIPTION: the floor is held between two utterances', () => {
  // `isSpeaking` is false in this gap, which is exactly when the mic opened and
  // heard Navi. `hasFloor` must not be.
  let q = createSpeechQueue();
  q = enqueue(q, 'première phrase').queue;
  q = enqueue(q, 'deuxième phrase').queue;

  const first = begin(q);
  q = finish(first.queue);

  assert.strictEqual(
    hasFloor(q),
    true,
    'between two utterances Navi still owes the user a sentence'
  );
});

check('the floor is released only when nothing is left', () => {
  let q = createSpeechQueue();
  assert.strictEqual(hasFloor(q), false);

  q = enqueue(q, 'seule phrase').queue;
  assert.strictEqual(hasFloor(q), true, 'queued but not started still holds it');

  const started = begin(q);
  assert.strictEqual(hasFloor(started.queue), true);
  q = finish(started.queue);
  assert.strictEqual(hasFloor(q), false);
});

// --- interrupting -------------------------------------------------------------

check('an interruption clears the backlog, not just the current sentence', () => {
  // Playing the next queued line at someone who just cut in reads as Navi
  // ignoring them.
  let q = createSpeechQueue();
  q = enqueue(q, 'un').queue;
  q = enqueue(q, 'deux').queue;
  q = enqueue(q, 'trois').queue;
  q = begin(q).queue;

  const cut = interrupt(q);
  assert.strictEqual(size(cut.queue), 0);
  assert.strictEqual(hasFloor(cut.queue), false);
  assert.strictEqual(cut.cancelled.length, 3, 'the caller can log what was dropped');
});

check('interrupting an empty queue is harmless', () => {
  const cut = interrupt(createSpeechQueue());
  assert.strictEqual(size(cut.queue), 0);
  assert.deepStrictEqual(cut.cancelled, []);
});

// --- what must not be said twice ---------------------------------------------

check('the same sentence twice is said once', () => {
  // A re-render or a retry, never someone wanting to hear it again.
  let q = createSpeechQueue();
  q = enqueue(q, 'Page adaptée.').queue;
  const second = enqueue(q, 'Page adaptée.');
  assert.strictEqual(second.accepted, false);
  assert.strictEqual(size(second.queue), 1);
});

check('a repeat of what is being spoken right now is also dropped', () => {
  let q = createSpeechQueue();
  q = enqueue(q, 'J’ouvre fnac.com…').queue;
  q = begin(q).queue;
  const again = enqueue(q, 'J’ouvre fnac.com…');
  assert.strictEqual(again.accepted, false);
});

check('whitespace differences are the same sentence', () => {
  let q = createSpeechQueue();
  q = enqueue(q, 'Bonjour').queue;
  assert.strictEqual(enqueue(q, '  Bonjour  ').accepted, false);
  assert.strictEqual(enqueue(q, 'Bonjour\n').accepted, false);
});

check('empty text is never queued', () => {
  const q = createSpeechQueue();
  for (const bad of ['', '   ', null, undefined]) {
    assert.strictEqual(enqueue(q, bad).accepted, false, String(bad));
  }
});

// --- runaway protection -------------------------------------------------------

check('a runaway producer drops the OLDEST, keeping what just happened', () => {
  let q = createSpeechQueue();
  for (let i = 0; i < MAX_PENDING + 3; i += 1) {
    q = enqueue(q, `phrase ${i}`).queue;
  }
  assert.strictEqual(size(q), MAX_PENDING);
  const { heard } = drain(q);
  assert.strictEqual(heard[heard.length - 1], `phrase ${MAX_PENDING + 2}`);
  assert.ok(!heard.includes('phrase 0'), 'the stalest line is the one dropped');
});

// --- the state machine itself -------------------------------------------------

check('begin on an empty queue yields nothing and changes nothing', () => {
  const started = begin(createSpeechQueue());
  assert.strictEqual(started.item, null);
  assert.strictEqual(size(started.queue), 0);
});

check('begin while already speaking does not skip ahead', () => {
  let q = createSpeechQueue();
  q = enqueue(q, 'un').queue;
  q = enqueue(q, 'deux').queue;
  const first = begin(q);
  const again = begin(first.queue);
  assert.strictEqual(again.item.text, 'un', 'still the one in progress');
  assert.strictEqual(size(again.queue), 2);
});

check('peek shows what is next only when nothing is being spoken', () => {
  let q = createSpeechQueue();
  q = enqueue(q, 'un').queue;
  assert.strictEqual(peek(q).text, 'un');
  q = begin(q).queue;
  assert.strictEqual(peek(q), null, 'busy');
});

check('every entry point tolerates a missing queue', () => {
  for (const fn of [peek, hasFloor, size, finish]) {
    assert.doesNotThrow(() => fn(undefined), fn.name);
  }
  assert.doesNotThrow(() => begin(null));
  assert.doesNotThrow(() => interrupt(null));
  assert.doesNotThrow(() => enqueue(null, 'x'));
});

console.log(`\n${checks} checks passed`);
