/**
 * Keep wake listening resilient across AppState changes.
 *
 * True always-on background mic needs a native foreground service; Android's
 * SpeechRecognizer is also main-thread bound and unreliable off-screen. We
 * resume wake when the app returns to the foreground instead of pulling in
 * Notifee (which was breaking the Android build with duplicate classes).
 */

import { AppState, Platform } from 'react-native';

let _active = false;
let _appStateSub = null;
let _onForeground = null;

/**
 * @param {{ onBecomeActive?: () => void }} [opts]
 */
export async function startBackgroundListen(opts = {}) {
  _onForeground = opts.onBecomeActive || null;
  if (_active) return true;
  _active = true;

  if (!_appStateSub) {
    _appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && _active) {
        _onForeground?.();
      }
    });
  }

  if (Platform.OS === 'android') {
    console.log('[bg-listen] AppState resume armed (no FGS / Notifee).');
  }
  return true;
}

export async function stopBackgroundListen() {
  _active = false;
  _onForeground = null;
  if (_appStateSub) {
    _appStateSub.remove();
    _appStateSub = null;
  }
}

export function isBackgroundListenActive() {
  return _active;
}

export default {
  startBackgroundListen,
  stopBackgroundListen,
  isBackgroundListenActive,
};
