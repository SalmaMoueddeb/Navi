/**
 * Shared lift for chrome that sits above the absolute NaviTabBar.
 * Must match `NaviTabBar` bar height: minTouchTarget + 30 + bottomInset.
 * Kept in one place so BrowserScreen and NaviChatDock cannot drift apart
 * and invent a double gap above the tabs.
 */
export function tabBarClearancePx(minTouchTarget, bottomInset = 0) {
  const tap = Number(minTouchTarget) || 48;
  const inset = Math.max(0, Number(bottomInset) || 0);
  return tap + 30 + inset;
}
