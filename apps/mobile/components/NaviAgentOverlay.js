/**
 * DEPRECATED — not mounted.
 *
 * Agent status / Pause / Stop now live in `NaviChatDock` so Navigation has a
 * single conversation surface. This module is kept only so old imports fail
 * loudly at review time rather than silently remounting a second card.
 *
 * Prefer editing the dock's agent-status header instead of reviving this file.
 */

export const AGENT_OVERLAY_DOCK_CLEARANCE = 0;

export default function NaviAgentOverlay() {
  return null;
}
