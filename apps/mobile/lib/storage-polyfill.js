import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

/**
 * Storage polyfill that provides a consistent interface across platforms
 * and prevents "window is not defined" errors in AsyncStorage
 */

// Mock window object for environments where it doesn't exist
if (typeof window === 'undefined' && typeof global !== 'undefined') {
  global.window = global;
}

// Ensure localStorage exists for compatibility with some libraries
if (typeof localStorage === 'undefined' && typeof global !== 'undefined') {
  global.localStorage = {
    getItem: (key) => null,
    setItem: (key, value) => {},
    removeItem: (key) => {},
    clear: () => {},
  };
}

// Enhanced AsyncStorage wrapper with error handling
export const SafeAsyncStorage = {
  async getItem(key) {
    try {
      return await AsyncStorage.getItem(key);
    } catch (error) {
      console.warn('AsyncStorage.getItem failed:', error);
      return null;
    }
  },

  async setItem(key, value) {
    try {
      await AsyncStorage.setItem(key, value);
      return true;
    } catch (error) {
      console.warn('AsyncStorage.setItem failed:', error);
      return false;
    }
  },

  async removeItem(key) {
    try {
      await AsyncStorage.removeItem(key);
      return true;
    } catch (error) {
      console.warn('AsyncStorage.removeItem failed:', error);
      return false;
    }
  },

  async clear() {
    try {
      await AsyncStorage.clear();
      return true;
    } catch (error) {
      console.warn('AsyncStorage.clear failed:', error);
      return false;
    }
  },

  async multiGet(keys) {
    try {
      return await AsyncStorage.multiGet(keys);
    } catch (error) {
      console.warn('AsyncStorage.multiGet failed:', error);
      return [];
    }
  },

  async multiSet(keyValuePairs) {
    try {
      await AsyncStorage.multiSet(keyValuePairs);
      return true;
    } catch (error) {
      console.warn('AsyncStorage.multiSet failed:', error);
      return false;
    }
  },

  async getAllKeys() {
    try {
      return await AsyncStorage.getAllKeys();
    } catch (error) {
      console.warn('AsyncStorage.getAllKeys failed:', error);
      return [];
    }
  },
};

export default SafeAsyncStorage;