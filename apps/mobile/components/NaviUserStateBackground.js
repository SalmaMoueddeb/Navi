import { useEffect } from 'react';
import {
  destroySharedNaviUserStateAgent,
  getSharedNaviUserStateAgent,
} from '@/services/NaviUserStateAgent';

/**
 * Mounts the user-state agent for the lifetime of the app shell and renders
 * nothing, mirroring NaviEyeTrackingBackground.
 *
 * Recovery runs before start so a history damaged by a force-kill is repaired
 * (losing at most the last line) rather than being read as a brand-new user.
 */
export default function NaviUserStateBackground() {
  useEffect(() => {
    const agent = getSharedNaviUserStateAgent();
    let cancelled = false;

    (async () => {
      try {
        const recovery = await agent.getStore().recoverIfNeeded();
        if (recovery?.repaired) {
          console.log('[UserState] history repaired on launch:', recovery);
        }
        if (!cancelled) await agent.start();
      } catch (error) {
        console.warn('[UserState] failed to start:', error.message);
      }
    })();

    return () => {
      cancelled = true;
      // Write out whatever the last partial window observed before tearing down,
      // so quitting the app does not silently discard it.
      agent.flush().finally(() => destroySharedNaviUserStateAgent());
    };
  }, []);

  return null;
}
