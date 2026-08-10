// Shim for the `ws` package on React Native / Metro SSR pass.
// @supabase/realtime-js imports `ws` as its WebSocket client. On React Native
// the runtime already provides a global WebSocket, so we just re-export it.
// We must guard `typeof WebSocket` because Metro also runs a Node.js SSR pass
// for the web bundle where the global does not exist yet — exporting `undefined`
// there is fine, realtime is disabled on SSR anyway.

const WS = typeof WebSocket !== 'undefined' ? WebSocket : undefined;

export default WS;
export { WS as WebSocket };