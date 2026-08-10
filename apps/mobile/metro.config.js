const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

// @supabase/realtime-js imports the Node.js `ws` package. On React Native the
// global WebSocket is already provided by the runtime, so we swap `ws` for a
// shim that re-exports it. The Node built-ins that `ws` pulls in (stream, zlib)
// must never reach the native bundle.
//
// `resolveRequest` runs for ALL platforms including Metro's SSR Node.js pass,
// so it catches what `alias` (client-only) misses.
config.resolver = {
  ...config.resolver,
  alias: {
    ...(config.resolver.alias || {}),
    ws: path.resolve(__dirname, 'lib/ws-shim.js'),
    stream: path.resolve(__dirname, 'lib/empty-shim.js'),
    zlib: path.resolve(__dirname, 'lib/empty-shim.js'),
  },
  resolveRequest: (context, moduleName, platform) => {
    const shims = {
      ws: path.resolve(__dirname, 'lib/ws-shim.js'),
      stream: path.resolve(__dirname, 'lib/empty-shim.js'),
      zlib: path.resolve(__dirname, 'lib/empty-shim.js'),
    };
    if (shims[moduleName]) {
      return { filePath: shims[moduleName], type: 'sourceFile' };
    }
    return context.resolveRequest(context, moduleName, platform);
  },
};

module.exports = config;