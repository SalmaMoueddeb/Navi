/**
 * Thin filesystem adapter for the user-state store.
 *
 * Two reasons this exists rather than the store importing expo-file-system
 * directly: the store stays runnable under plain Node for its check script, and
 * the SDK-specific API is pinned in one place.
 *
 * API NOTE (SDK 54 / expo-file-system 19): the `FileSystem.documentDirectory` +
 * `writeAsStringAsync` + `moveAsync` functions are the LEGACY surface, reachable
 * only from 'expo-file-system/legacy'. The current API is the `Paths` / `File` /
 * `Directory` classes used below, whose `write()` and `move()` are synchronous
 * while `text()` is async.
 */

import { Directory, File, Paths } from 'expo-file-system';

const DIRECTORY_NAME = 'navi';

function naviDirectory() {
  const directory = new Directory(Paths.document, DIRECTORY_NAME);
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
  return directory;
}

function fileFor(name) {
  return new File(naviDirectory(), name);
}

/**
 * Records are serialised to ASCII-only JSON by the store, so a byte-per-char
 * conversion is exact. This deliberately avoids depending on TextEncoder, whose
 * availability varies by JS engine and React Native version.
 */
function asciiToBytes(text) {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    bytes[i] = text.charCodeAt(i) & 0xff;
  }
  return bytes;
}

export function createNaviUserStateFs() {
  return {
    async exists(name) {
      try {
        return fileFor(name).exists;
      } catch (e) {
        console.debug('[UserStateFs] exists failed:', e.message);
        return false;
      }
    },

    async readText(name) {
      try {
        const file = fileFor(name);
        if (!file.exists) return null;
        return await file.text();
      } catch (e) {
        console.debug('[UserStateFs] read failed:', e.message);
        return null;
      }
    },

    async writeText(name, text) {
      try {
        const file = fileFor(name);
        if (!file.exists) file.create({ overwrite: true });
        file.write(text);
        return true;
      } catch (e) {
        console.debug('[UserStateFs] write failed:', e.message);
        return false;
      }
    },

    /**
     * Append without rewriting the file, so history cost does not grow with
     * history size. A kill mid-append can only damage the trailing line, which
     * the store's parser skips.
     */
    async appendText(name, text) {
      try {
        const file = fileFor(name);
        if (!file.exists) {
          file.create({ overwrite: false, intermediates: true });
          file.write(text);
          return true;
        }
        const handle = file.open();
        try {
          handle.offset = handle.size || 0;
          handle.writeBytes(asciiToBytes(text));
        } finally {
          handle.close();
        }
        return true;
      } catch (e) {
        console.debug('[UserStateFs] append failed:', e.message);
        return false;
      }
    },

    async deleteFile(name) {
      try {
        const file = fileFor(name);
        if (file.exists) file.delete();
        return true;
      } catch (e) {
        console.debug('[UserStateFs] delete failed:', e.message);
        return false;
      }
    },

    async uriFor(name) {
      try {
        return fileFor(name).uri;
      } catch {
        return null;
      }
    },
  };
}
