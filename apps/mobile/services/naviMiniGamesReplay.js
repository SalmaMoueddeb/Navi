/**
 * NAVI — "refaire les mini-jeux", answered now rather than next launch.
 *
 * THE PROBLEM. The replay button lives in the Compte tab. The thing that can
 * actually show the games is `RootNavigator`'s `step` state, in `app/_layout.js`
 * — ABOVE the tab navigator. Neither is in the other's tree, so there is no
 * prop path and no shared context.
 *
 * What the button did instead was clear the onboarding key and say « Les jeux
 * démarreront au prochain lancement ». That is a correct sentence and a bad
 * answer: the user asked for something, was told yes, and nothing happened. On
 * a phone that is rarely cold-started it might be days before the games appear,
 * by which point they arrive unexplained.
 *
 * WHY A MODULE AND NOT A PROP — the same reasoning that put
 * `naviComposerPresence` and `naviTaskHandoff` here. A one-line event bus is
 * cheaper than threading a callback through a navigator that is not designed to
 * carry one.
 *
 * A SET OF LISTENERS, NOT ONE SLOT. `voiceEvents` exists because single
 * callback slots let whichever component unmounted last silently detach the
 * other's handler. There is only one subscriber today, and that is exactly when
 * the cheap mistake gets made.
 */

const listeners = new Set();

/**
 * Ask for the mini-games to start.
 *
 * Fire-and-forget: the caller has already cleared the onboarding key, and this
 * only asks whoever owns the step machine to act on it. If nothing is listening
 * — the app is mid-teardown, say — the key is still cleared and the games run
 * at the next launch, which is the old behaviour rather than a broken one.
 */
export function requestMiniGamesReplay() {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // One bad subscriber must not stop the others being told.
    }
  });
}

export function subscribeMiniGamesReplay(listener) {
  if (typeof listener !== 'function') return () => {};
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Tests only. */
export function _resetMiniGamesReplay() {
  listeners.clear();
}
