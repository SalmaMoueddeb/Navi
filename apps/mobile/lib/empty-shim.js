/**
 * Empty shim for Node.js modules that aren't needed in React Native
 * 
 * This prevents Node.js-specific modules like 'stream' and 'zlib' 
 * from being imported in the React Native bundle.
 */

// Export empty object to satisfy imports
export default {};

// Provide common stream-like methods as no-ops
export const Duplex = class Duplex {};
export const Readable = class Readable {};
export const Writable = class Writable {};
export const Transform = class Transform {};
export const PassThrough = class PassThrough {};

// Provide zlib methods as no-ops
export const deflate = () => {};
export const inflate = () => {};
export const gzip = () => {};
export const gunzip = () => {};
