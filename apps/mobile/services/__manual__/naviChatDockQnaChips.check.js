/**
 * NAVI — the Q&A suggestion chips are wired correctly in NaviChatDock.
 *
 * WHAT THIS GUARDS. The page-content Q&A pipeline
 * (routers/chat.py::_page_context_prompt_block, wired the previous pass) had
 * no discoverable entry point: the only hint was an empty-transcript message
 * that stops showing the moment any message exists — which is almost always,
 * since a search alone already populates the transcript. These chips are
 * gated on the dock actually being able to answer right now, NOT on an empty
 * transcript, which is the condition that made the old hint invisible.
 *
 * `NaviChatDock.js` uses ES `import`/`export` and React hooks — not
 * requireable or instantiable under plain node (same situation as
 * `NaviBrowserConversation.js`, `NaviBrowserAgent.js`). Source-text
 * assertions, same convention as mayNavigateEarly.check.js /
 * naviBrowserConversation.check.js.
 *
 * Run: node services/__manual__/naviChatDockQnaChips.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../components/NaviChatDock.js'), 'utf8');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('NaviChip is imported', () => {
  assert.ok(source.includes("import NaviChip from './ui/NaviChip';"));
});

check('pageOpen is accepted as a prop, defaulting to false', () => {
  assert.ok(/pageOpen = false,/.test(source));
});

function qnaBlock() {
  const idx = source.indexOf('s.qnaChips');
  assert.ok(idx > 0, 'qnaChips block not found');
  // Back up to the start of the guarding condition.
  const start = source.lastIndexOf('{pageOpen', idx);
  assert.ok(start > 0, 'could not find the pageOpen guard before the chips');
  const end = source.indexOf(') : null}', start);
  return source.slice(start, end);
}

check('the chips require a real page, not a parked question, not mid-action', () => {
  const block = qnaBlock();
  assert.ok(block.includes('pageOpen'));
  assert.ok(block.includes('!needsAnswer'));
  assert.ok(block.includes('!busy'));
  assert.ok(block.includes('!agentIsLive(agentState)'));
});

check('the chips are NOT conditioned on an empty transcript', () => {
  // THE BUG THIS AVOIDS. `messages.length === 0` was the old empty-state
  // gate, and it is exactly why nothing invited a question in practice.
  const block = qnaBlock();
  assert.ok(!block.includes('messages.length'), block);
});

check('both chips fill the input rather than sending immediately', () => {
  const block = qnaBlock();
  const setInputCalls = block.match(/setInput\(/g) || [];
  assert.strictEqual(setInputCalls.length, 2, block);
  assert.ok(!/onPress=\{.*send\(/.test(block), 'chips must not auto-send');
});

check('qnaChips style is defined', () => {
  assert.ok(source.includes('qnaChips: {'));
});

// --- BrowserScreen wires the pageOpen prop through --------------------

const browserScreenSource = fs.readFileSync(
  path.join(__dirname, '../../components/BrowserScreen.js'),
  'utf8'
);

check('BrowserScreen passes pageOpen to NaviChatDock', () => {
  const idx = browserScreenSource.indexOf('<NaviChatDock');
  assert.ok(idx > 0, 'NaviChatDock not rendered in BrowserScreen');
  const block = browserScreenSource.slice(idx, idx + 400);
  assert.ok(block.includes('pageOpen={!!currentUrl}'), block);
});

console.log(`\n${checks} checks passed`);
