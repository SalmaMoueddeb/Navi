/**
 * NAVI — "is the user in the middle of something?"
 *
 * A proposal to change the interface is never urgent. Raising one while a chat
 * reply is still streaming, or while a game is being played, interrupts the
 * thing the user actually came to do in order to ask about something they did
 * not. So callers mark themselves busy, and the prompt waits for the next quiet
 * moment.
 *
 * Deliberately a module singleton rather than context: the things that need to
 * claim busy (a streaming fetch, a game loop) are not all React components, and
 * threading a provider through them would be more machinery than the problem
 * deserves.
 */

const listeners = new Set();
const claims = new Set();

/**
 * Mark a reason as busy. Returns the release function.
 *
 * A set of named claims rather than a counter, so a component that unmounts
 * mid-flight and re-claims on remount cannot leave the app permanently busy.
 */
export function claimBusy(reason) {
  claims.add(reason);
  notify();
  return () => releaseBusy(reason);
}

export function releaseBusy(reason) {
  if (claims.delete(reason)) notify();
}

export function isBusy() {
  return claims.size > 0;
}

/**
 * Is one PARTICULAR thing busy?
 *
 * `isBusy` answers "may I interrupt", which is what the adaptation prompt
 * needed. The tab bar asks a narrower question — "is the browser agent driving
 * the page right now" — because it hides itself while that is true, and hiding
 * navigation because a chat reply is streaming would strand the user.
 */
export function isClaimed(reason) {
  return claims.has(reason);
}

export function subscribeBusy(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify() {
  const busy = claims.size > 0;
  listeners.forEach((listener) => {
    try {
      listener(busy);
    } catch {
      // One bad listener must not stop the others being told.
    }
  });
}
