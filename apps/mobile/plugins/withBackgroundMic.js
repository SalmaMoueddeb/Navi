/**
 * Expo config plugin:
 * - mic / speech permissions + iOS audio background
 * - storage maxSdkVersion merge fix
 * - Jetifier + patch @react-native-voice/voice off Support Library
 */

const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withInfoPlist,
  withGradleProperties,
  withDangerousMod,
} = require('@expo/config-plugins');

function ensurePermission(manifest, name, attrs = {}) {
  const perms = manifest['uses-permission'] || [];
  const existing = perms.find((p) => p.$?.['android:name'] === name);
  if (existing) {
    Object.assign(existing.$, attrs);
    return;
  }
  perms.push({ $: { 'android:name': name, ...attrs } });
  manifest['uses-permission'] = perms;
}

function withAndroidBackgroundMic(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    if (!manifest.$) manifest.$ = {};
    manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';

    ensurePermission(manifest, 'android.permission.RECORD_AUDIO');
    ensurePermission(manifest, 'android.permission.POST_NOTIFICATIONS');
    ensurePermission(manifest, 'android.permission.WAKE_LOCK');
    ensurePermission(manifest, 'android.permission.READ_EXTERNAL_STORAGE', {
      'android:maxSdkVersion': '32',
      'tools:replace': 'android:maxSdkVersion',
    });
    ensurePermission(manifest, 'android.permission.WRITE_EXTERNAL_STORAGE', {
      'android:maxSdkVersion': '32',
      'tools:replace': 'android:maxSdkVersion',
    });
    return cfg;
  });
}

function withJetifier(config) {
  return withGradleProperties(config, (cfg) => {
    const props = cfg.modResults;
    const idx = props.findIndex((p) => p.type === 'property' && p.key === 'android.enableJetifier');
    if (idx >= 0) {
      props[idx].value = 'true';
    } else {
      props.push({ type: 'property', key: 'android.enableJetifier', value: 'true' });
    }
    return cfg;
  });
}

function withVoiceAndroidx(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const gradlePath = path.join(
        cfg.modRequest.projectRoot,
        'node_modules',
        '@react-native-voice',
        'voice',
        'android',
        'build.gradle'
      );
      if (!fs.existsSync(gradlePath)) return cfg;
      let contents = fs.readFileSync(gradlePath, 'utf8');
      if (contents.includes('androidx.appcompat:appcompat')) return cfg;
      contents = contents.replace(
        /implementation\s+"com\.android\.support:appcompat-v7:\$\{supportVersion\}"/,
        'implementation "androidx.appcompat:appcompat:1.6.1"'
      );
      // Drop unused supportVersion helper if still present.
      contents = contents.replace(
        /def supportVersion = rootProject\.hasProperty\('supportLibVersion'\) \? rootProject\.supportLibVersion : DEFAULT_SUPPORT_LIB_VERSION\r?\n\r?\n/,
        ''
      );
      fs.writeFileSync(gradlePath, contents);
      return cfg;
    },
  ]);
}

function withIosBackgroundAudio(config) {
  return withInfoPlist(config, (cfg) => {
    const modes = new Set(cfg.modResults.UIBackgroundModes || []);
    modes.add('audio');
    cfg.modResults.UIBackgroundModes = Array.from(modes);
    return cfg;
  });
}

function withBackgroundMic(config) {
  config = withAndroidBackgroundMic(config);
  config = withJetifier(config);
  config = withVoiceAndroidx(config);
  config = withIosBackgroundAudio(config);
  return config;
}

module.exports = withBackgroundMic;
