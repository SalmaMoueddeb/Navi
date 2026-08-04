/**
 * NAVI — stopping at a wall, and only at a wall.
 *
 * Two failures, in opposite directions, and the tests below are split between
 * them:
 *
 *   Not stopping   the agent keeps clicking at a captcha, the page never moves,
 *                  and the user is eventually told « Navi n'avance plus » — true,
 *                  and useless, because it never says the site is asking them to
 *                  prove they are human.
 *
 *   Stopping too much   handing back on a cookie banner. The agent CAN click
 *                  "Accepter", and absorbing that tedium is the whole reason it
 *                  exists. This one is easy to introduce while fixing the first.
 *
 * Run: node services/__manual__/challengeDetection.check.js
 */

const assert = require('assert');
const {
  detectChallenge,
  MAX_ELEMENTS_FOR_LOGIN_WALL,
} = require('../calculations/challengeDetection');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

function snapshot(overrides = {}) {
  return {
    url: 'https://mytek.tn',
    title: 'Mytek',
    challenge: null,
    elements: [
      { ref: '1', tag: 'input', label: 'Rechercher' },
      { ref: '2', tag: 'button', label: 'Rechercher' },
    ],
    ...overrides,
  };
}

// --- what must stop --------------------------------------------------------

check('a captcha hands back', () => {
  const wall = detectChallenge(snapshot({ challenge: 'captcha' }));
  assert.ok(wall);
  assert.strictEqual(wall.kind, 'captcha');
  assert.ok(/robot/i.test(wall.message), wall.message);
});

check('a browser check hands back', () => {
  const wall = detectChallenge(snapshot({ challenge: 'bot_check' }));
  assert.strictEqual(wall.kind, 'bot_check');
});

check('a login wall hands back', () => {
  // A password field on a page with nothing else to do. `agentGuards` refuses
  // sensitive fields outright, so continuing would only produce blocked actions.
  const wall = detectChallenge(
    snapshot({
      elements: [
        { ref: '1', tag: 'input', label: 'Email' },
        { ref: '2', tag: 'input', type: 'password', sensitive: true },
        { ref: '3', tag: 'button', label: 'Se connecter' },
      ],
    })
  );
  assert.strictEqual(wall.kind, 'login');
  assert.ok(/mot de passe/i.test(wall.message), wall.message);
});

check('every handback says what the user should do', () => {
  // A wall the user is not told how to clear is a dead end with better wording.
  for (const kind of ['captcha', 'bot_check']) {
    const wall = detectChallenge(snapshot({ challenge: kind }));
    assert.ok(/dites-moi|faites-la/i.test(wall.message), `${kind}: ${wall.message}`);
  }
});

// --- what must NOT stop ----------------------------------------------------

check('a cookie banner is not a wall', () => {
  // THE OVER-CORRECTION. Clicking "Accepter" is exactly the tedium the agent is
  // for. Handing this back would be a downgrade dressed as caution.
  const wall = detectChallenge(
    snapshot({
      elements: [
        { ref: '1', tag: 'button', label: 'Accepter les cookies' },
        { ref: '2', tag: 'button', label: 'Refuser' },
        { ref: '3', tag: 'a', label: 'Politique de confidentialité' },
      ],
    })
  );
  assert.strictEqual(wall, null);
});

check('an ordinary page with a login form in the header is not a wall', () => {
  // Plenty of sites carry a login box beside perfectly workable content. The
  // password field only counts when it is essentially all there is.
  const elements = [{ ref: '99', tag: 'input', type: 'password', sensitive: true }];
  for (let i = 0; i < MAX_ELEMENTS_FOR_LOGIN_WALL + 5; i += 1) {
    elements.push({ ref: String(i), tag: 'a', label: `Produit ${i}` });
  }
  assert.strictEqual(detectChallenge(snapshot({ elements })), null);
});

check('a normal search page is not a wall', () => {
  assert.strictEqual(detectChallenge(snapshot()), null);
});

check('an unknown challenge string is ignored, not guessed at', () => {
  // The in-page detector sends a closed set. Anything else is a version skew,
  // and inventing a handback from it would stop the agent on a working page.
  assert.strictEqual(detectChallenge(snapshot({ challenge: 'something_new' })), null);
});

check('an empty page is not a login wall', () => {
  // No elements at all is the "not scriptable yet" case, which the snapshot
  // readiness policy already owns. Claiming it as a login wall would pre-empt it.
  assert.strictEqual(detectChallenge(snapshot({ elements: [] })), null);
});

// --- robustness ------------------------------------------------------------

check('garbage input never produces a wall', () => {
  for (const bad of [null, undefined, 'nope', 42, []]) {
    assert.strictEqual(detectChallenge(bad), null, String(bad));
  }
});

check('a snapshot with no elements array is handled', () => {
  assert.strictEqual(detectChallenge({ url: 'x', challenge: null }), null);
  assert.ok(detectChallenge({ challenge: 'captcha' }), 'the page flag stands alone');
});

console.log(`\n${checks} checks passed`);
