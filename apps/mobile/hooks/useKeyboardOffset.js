/**
 * NAVI — how far the composer has to lift so you can see what you type.
 *
 * WHY THIS IS MEASURED AND NOT ASSUMED. There were two different wrong answers
 * in the app, and both were guesses about the platform:
 *
 *   NaviIntakeScreen  `<KeyboardAvoidingView behavior={undefined}>` on Android —
 *                     which does NOTHING and defers to the manifest's
 *                     `windowSoftInputMode="adjustResize"`. But `app.json` sets
 *                     `edgeToEdgeEnabled: true`, and on Android 15+ that changes
 *                     what adjustResize actually resizes. Nobody lifted the
 *                     field, so the keyboard sat on top of it.
 *                     It also passed `keyboardVerticalOffset={90}` — a constant
 *                     calibrated against the OLD tab bar. The bar is now
 *                     `minTouchTarget + 30 + insets.bottom` and GROWS with the
 *                     "Très grand texte" setting, so the number was most wrong
 *                     for the user who most needs it.
 *
 *   NaviChatDock      added the full keyboard height to a sheet pinned at
 *                     bottom:0 — correct on iOS, double-compensation on an
 *                     Android that had already resized the window, which threw
 *                     the composer off the top of the screen.
 *
 * WHAT IT DOES INSTEAD: MEASURES THE OVERLAP. `endCoordinates.screenY` is where
 * the top of the keyboard meets the screen; anything of our window below that
 * line is covered, and that is exactly what has to be given back. It stays
 * correct under edge-to-edge, under adjustResize, and under the in-between
 * Android 15 behaviour, without this file needing to know which it is in.
 *
 * The obvious alternative — `screen − window − chrome`, "how much did the OS
 * already absorb" — was tried first and UNDER-COUNTS: on a window the system
 * only partly resized it returns too small a lift and leaves the composer under
 * the keyboard. It survives here only as the fallback for the rare platform
 * that reports no `screenY`.
 */

import { useEffect, useRef, useState } from 'react';
import { Dimensions, Keyboard, Platform } from 'react-native';

/**
 * Pixels the content must lift by, right now. `0` when no keyboard is up, or
 * when the system has already made room.
 *
 * @param {{extra?: number}} [options] extra padding to add while the keyboard
 *   is up — e.g. the height of a bar that sits below the input.
 * @returns {number}
 */
export function useKeyboardOffset({ extra = 0 } = {}) {
  const [offset, setOffset] = useState(0);

  // The screen/window gap with NO keyboard up: status bar, navigation bar.
  // Captured at mount so the measurement below compares like with like and does
  // not mistake system chrome for the keyboard.
  const baseChrome = useRef(
    Math.max(0, Dimensions.get('screen').height - Dimensions.get('window').height)
  );

  useEffect(() => {
    // iOS reports before the animation so the lift can be in step with it;
    // Android only reports after, and asking for `Will` there yields nothing.
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const onShow = Keyboard.addListener(showEvent, (event) => {
      const { height: windowH } = Dimensions.get('window');
      const keyboardTop = event?.endCoordinates?.screenY;

      let overlap;
      if (typeof keyboardTop === 'number' && Number.isFinite(keyboardTop)) {
        // How much of our window the keyboard is actually sitting on.
        overlap = Math.max(0, Math.round(windowH - keyboardTop));
      } else {
        // No `screenY` (rare): fall back to compensating whatever the resize
        // did not absorb. Known to under-count — see the header — so it is the
        // fallback and not the rule.
        const keyboard = event?.endCoordinates?.height || 0;
        const { height: screenH } = Dimensions.get('screen');
        const alreadyHandled = Math.max(0, screenH - windowH - baseChrome.current);
        overlap = Math.max(0, keyboard - alreadyHandled);
      }

      // `extra` only applies when something is actually being lifted: adding it
      // to a zero offset would move the composer for no reason.
      setOffset(overlap > 0 ? overlap + extra : 0);
    });

    const onHide = Keyboard.addListener(hideEvent, () => setOffset(0));

    return () => {
      onShow.remove();
      onHide.remove();
    };
  }, [extra]);

  return offset;
}

export default useKeyboardOffset;
