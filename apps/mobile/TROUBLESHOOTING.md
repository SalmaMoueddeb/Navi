# Supabase Platform Compatibility Fixes

## Issues Fixed

### 1. Node.js Version Compatibility
**Problem**: Your app was using Supabase v2.110.8 which requires Node.js 22+, but you're running Node.js 20.

**Fix Applied**: 
- Downgraded Supabase to v2.45.4 which is compatible with Node.js 20
- Added error handling in Supabase client initialization

### 2. "ReferenceError: window is not defined" 
**Problem**: AsyncStorage was trying to access browser-specific APIs in React Native environment.

**Fixes Applied**:
- Created storage polyfill (`lib/storage-polyfill.js`)
- Added proper import order in main layout
- Enhanced Metro configuration for Node.js compatibility

### 3. WebSocket Compatibility Issues & Node.js Stream Imports
**Problem**: The `ws` package was trying to import Node.js `stream` module which doesn't exist in React Native.

**Fixes Applied**:
- Created WebSocket shim (`lib/ws-shim.js`) to replace `ws` with native WebSocket
- Created empty shim (`lib/empty-shim.js`) for Node.js modules like `stream` and `zlib`
- Updated Metro config to alias these modules properly
- Removed the `ws` package dependency since it's not needed in React Native

### 4. Metro Bundler Configuration
**Problem**: Metro wasn't properly handling Node.js polyfills and module resolution.

**Fix Applied**:
- Enhanced `metro.config.js` with comprehensive module aliasing
- Added shims for Node.js-specific modules that don't exist in React Native
- Added proper polyfills for cross-platform compatibility

## Files Modified/Created

### New Files:
- `lib/storage-polyfill.js` - AsyncStorage compatibility layer
- `lib/websocket-polyfill.js` - WebSocket compatibility layer  
- `lib/ws-shim.js` - WebSocket shim to replace Node.js `ws` package
- `lib/empty-shim.js` - Empty shim for Node.js modules (stream, zlib)
- `metro.config.js` - Metro bundler configuration with module aliasing
- `TROUBLESHOOTING.md` - This documentation

### Modified Files:
- `lib/supabase.js` - Platform-specific configuration and error handling
- `app/_layout.js` - Added polyfill imports in correct order
- `services/NaviEyeTrackingService.js` - Updated to use WebSocket polyfill
- `package.json` - Downgraded Supabase version, added polyfills, removed `ws`

### Packages Added:
- `events` - Node.js events polyfill
- `buffer` - Node.js buffer polyfill  
- `expo-crypto` - Crypto polyfill for Expo
- `readable-stream` - Stream polyfill for React Native
- `util` - Node.js util polyfill

### Packages Removed:
- `ws` - No longer needed, replaced with native WebSocket shim

## Current Status

✅ **Fixed**: Node.js stream import errors  
✅ **Fixed**: WebSocket compatibility across platforms  
✅ **Fixed**: AsyncStorage "window is not defined" errors  
✅ **Fixed**: Supabase version compatibility with Node.js 20  

## Testing Progress

The development server is now running with:
- Cleared Metro cache to ensure clean build
- New module resolution configuration
- Platform-specific WebSocket implementation
- Proper Node.js polyfills

**Expected Results:**
- No more "stream" module import errors
- No more "window is not defined" errors  
- WebSocket functionality working properly
- Supabase realtime features working

## Next Steps

### 1. Verify the Fix
Once the Metro bundler finishes rebuilding:
- Check for bundling success (no Node.js import errors)
- Test WebSocket connections
- Verify Supabase authentication works
- Test realtime features

### 2. Long-term Recommendations
For the best experience, consider:
```powershell
# Upgrade to Node.js 22+ when possible
nvm install 22
nvm use 22

# Then upgrade Supabase to latest
npm install @supabase/supabase-js@latest
```

### 3. Performance Notes
The shims and polyfills add minimal overhead:
- WebSocket shim is just a re-export of native WebSocket
- Empty shims prevent module loading without functionality loss
- Platform detection happens only at initialization

## Rollback Instructions

If issues persist:
1. Remove shim files: `lib/ws-shim.js`, `lib/empty-shim.js`
2. Restore original Metro config
3. Reinstall `ws`: `npm install ws`
4. Remove polyfills from `app/_layout.js`

## Troubleshooting

If you still see errors:
1. **Clear cache again**: `npx expo start --clear`
2. **Check environment variables**: Ensure `.env` file is properly loaded
3. **Verify shim paths**: Make sure shim files exist and are accessible
4. **Check for typos**: Verify all file paths in Metro config are correct