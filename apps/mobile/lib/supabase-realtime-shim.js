/**
 * Supabase Realtime Shim for React Native
 * 
 * This replaces @supabase/realtime-js which depends on Node.js 'ws' package
 * and its 'stream'/'zlib' dependencies that don't exist in React Native.
 */

// Create a minimal RealtimeClient that implements the same interface
// but uses native WebSocket instead of ws
export class RealtimeClient {
  constructor(url, options) {
    this.url = url;
    this.options = options;
    this.connection = null;
    this.callbacks = [];
  }

  async connect() {
    // Create a native WebSocket connection
    this.connection = new WebSocket(this.url);
    
    return { error: null };
  }

  async disconnect() {
    if (this.connection) {
      this.connection.close();
      this.connection = null;
    }
    return { error: null };
  }

  subscribe(params, callback) {
    this.callbacks.push(callback);
    return { unsubscribe: () => {} };
  }

  async send(payload) {
    if (this.connection && this.connection.readyState === WebSocket.OPEN) {
      this.connection.send(JSON.stringify(payload));
      return { error: null };
    }
    return { error: new Error('Not connected') };
  }

  async close() {
    return await this.disconnect();
  }
}

// Export the default function that creates a RealtimeClient
export default function createRealtimeClient(url, options) {
  return new RealtimeClient(url, options);
}

// Export other symbols that might be imported
export const CHANNEL_EVENTS = {
  CLOSE: 'CLOSE',
  ERROR: 'ERROR',
  STATE_CHANGE: 'STATE_CHANGE',
  SYNC: 'SYNC',
  JOIN: 'JOIN',
  LEAVE: 'LEAVE',
  INSERT: 'INSERT',
  UPDATE: 'UPDATE',
  DELETE: 'DELETE',
};

export const DEFAULT_HEADERS = {};
export const DEFAULT_TIMEOUT = 10000;

// Export a mock channel function
export function channel(name, options) {
  return {
    name,
    options,
    subscribe: (params, callback) => ({ unsubscribe: () => {} }),
    on: (event, filter, callback) => ({ subscribe: () => {} }),
    send: (payload) => ({ error: null }),
    presence: { track: () => ({ error: null }), untrack: () => ({ error: null }), get: () => ({ data: [], error: null }) },
  };
}