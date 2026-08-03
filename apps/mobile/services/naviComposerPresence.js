/**
 * NAVI — which composer is on screen, so there is never more than one mic.
 *
 * THE PROBLEM. Two microphones are visible at the same moment on the Navigation
 * tab: the dock's, in the composer over the page, and the global floating one
 * that follows the user across every screen. They do the same thing, they are
 * eight millimetres apart, and nothing on screen says which is which. For an app
 * built for people who find small targets hard, offering two identical targets
 * for one action is worse than offering none.
 *
 * WHY A MODULE AND NOT A PROP. The floating mic is mounted in the root layout,
 * ABOVE the tab navigator; the dock lives inside one tab's screen. Neither is in
 * the other's tree, so there is no prop path and no shared context — the same
 * constraint that put `naviTaskHandoff` and `NaviBrowserConversation` here.
 *
 * WHY NOT FOLD IT INTO `NaviBrowserConversation`. That module answers "where does
 * this turn go?". This one answers "what is currently drawn?". They happen to
 * both be about the dock today, and they would drift the moment a second
 * composer existed anywhere else.
 *
 * DELIBERATELY A COUNT, NOT A BOOLEAN. Screens mount and unmount in overlapping
 * order during a tab change: the incoming dock can claim before the outgoing one
 * releases. A boolean would leave the floating mic hidden forever after one such
 * swap, which is a worse failure than briefly showing two.
 */

let openComposers = 0;
const listeners = new Set();

function notify() {
  const visible = openComposers > 0;
  for (const listener of Array.from(listeners)) {
    try {
      listener(visible);
    } catch {
      // One subscriber throwing must not stop the others from hearing about it.
    }
  }
}

/**
 * Declare a composer visible. Returns its release function.
 *
 * Idempotent per call site by construction: each caller holds exactly one
 * release and calling it twice is a no-op, so a double cleanup — React strict
 * mode, or an unmount racing a re-render — cannot drive the count negative.
 */
export function claimComposer() {
  openComposers += 1;
  notify();

  let released = false;
  return () => {
    if (released) return;
    released = true;
    openComposers = Math.max(0, openComposers - 1);
    notify();
  };
}

/** True when some screen is already showing a text/voice composer. */
export function isComposerOpen() {
  return openComposers > 0;
}

export function subscribeComposerPresence(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Test seam. Never called by the app. */
export function _resetComposerPresence() {
  openComposers = 0;
  listeners.clear();
}
