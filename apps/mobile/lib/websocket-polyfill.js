// WebSocket polyfill — guards against the SSR/Node pass Metro runs for web
// bundles, where neither `window` nor `WebSocket` exist yet.

let WebSocketPolyfill;

if (typeof WebSocket !== 'undefined') {
  // Browser (web target) or React Native runtime — native WebSocket is present.
  WebSocketPolyfill = WebSocket;
} else if (typeof global !== 'undefined') {
  // Node.js / Metro SSR pass: install a no-op stub so imports don't crash.
  // Nothing in the app sends real WebSocket frames during SSR.
  class StubWebSocket {
    constructor() {
      this.readyState = 3; // CLOSED
    }
    close() {}
    send() {}
    static get CONNECTING() { return 0; }
    static get OPEN() { return 1; }
    static get CLOSING() { return 2; }
    static get CLOSED() { return 3; }
  }
  global.WebSocket = StubWebSocket;
  WebSocketPolyfill = StubWebSocket;
}

export default WebSocketPolyfill;