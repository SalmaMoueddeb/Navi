/**
 * On-device ASR via whisper.rn (react-native-whisper binding).
 *
 * Models download once into the app documents dir (tiny multilingual + Silero VAD).
 * Realtime wake uses RealtimeTranscriber + PCM mic stream when native modules load.
 */

import { Platform } from 'react-native';
import { getVoiceLangCode } from '@/services/voice/voiceLocale';

import {
  commandFromWakeTranscript,
  shouldTriggerWake,
} from './phrases';

const WHISPER_MODEL_URL =
  'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin';
const VAD_MODEL_URL =
  'https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin';

const WHISPER_FILE = 'ggml-tiny.bin';
const VAD_FILE = 'ggml-silero-v6.2.0.bin';

let initWhisper = null;
let initWhisperVad = null;
let RealtimeTranscriber = null;
let AudioPcmStreamAdapter = null;
let RNFS = null;

try {
  const whisper = require('whisper.rn');
  initWhisper = whisper.initWhisper;
  initWhisperVad = whisper.initWhisperVad;
} catch {
  // Expo Go / missing native binary
}

try {
  RealtimeTranscriber = require('whisper.rn/src/realtime-transcription').RealtimeTranscriber;
} catch {
  try {
    RealtimeTranscriber = require('whisper.rn/realtime-transcription').RealtimeTranscriber;
  } catch {
    RealtimeTranscriber = null;
  }
}

try {
  AudioPcmStreamAdapter =
    require('whisper.rn/src/realtime-transcription/adapters').AudioPcmStreamAdapter;
} catch {
  try {
    AudioPcmStreamAdapter =
      require('whisper.rn/realtime-transcription/adapters').AudioPcmStreamAdapter;
  } catch {
    AudioPcmStreamAdapter = null;
  }
}

try {
  RNFS = require('react-native-fs');
} catch {
  RNFS = null;
}

class WhisperEngine {
  constructor() {
    this._ready = false;
    this._loading = null;
    this._whisper = null;
    this._vad = null;
    this._transcriber = null;
    this._wakeCallback = null;
    this._wakeWanted = false;
    this._isSpeakingGate = () => false;
    this._downloadProgress = 0;
  }

  get available() {
    return !!(initWhisper && RNFS && RealtimeTranscriber && AudioPcmStreamAdapter);
  }

  get isReady() {
    return this._ready;
  }

  get downloadProgress() {
    return this._downloadProgress;
  }

  setSpeakingGate(fn) {
    this._isSpeakingGate = typeof fn === 'function' ? fn : () => false;
  }

  _modelPath(name) {
    return `${RNFS.DocumentDirectoryPath}/${name}`;
  }

  async _downloadIfNeeded(url, name) {
    const path = this._modelPath(name);
    if (await RNFS.exists(path)) return path;
    console.log(`[whisper] downloading ${name}…`);
    const tmp = `${path}.tmp`;
    const result = await RNFS.downloadFile({
      fromUrl: url,
      toFile: tmp,
      progressDivider: 5,
      begin: () => {
        this._downloadProgress = 0;
      },
      progress: (p) => {
        if (p.contentLength > 0) {
          this._downloadProgress = p.bytesWritten / p.contentLength;
        }
      },
    }).promise;
    if (result.statusCode && result.statusCode >= 400) {
      try {
        await RNFS.unlink(tmp);
      } catch {
        // ignore
      }
      throw new Error(`Whisper model download failed (${result.statusCode})`);
    }
    await RNFS.moveFile(tmp, path);
    this._downloadProgress = 1;
    return path;
  }

  /** Prepare models + contexts. Safe to call repeatedly. */
  async ensureReady() {
    if (this._ready) return true;
    if (!this.available) return false;
    if (this._loading) return this._loading;

    this._loading = (async () => {
      try {
        const whisperPath = await this._downloadIfNeeded(WHISPER_MODEL_URL, WHISPER_FILE);
        const vadPath = await this._downloadIfNeeded(VAD_MODEL_URL, VAD_FILE);

        this._whisper = await initWhisper({
          filePath: whisperPath.startsWith('file://') ? whisperPath : `file://${whisperPath}`,
        });
        this._vad = await initWhisperVad({
          filePath: vadPath.startsWith('file://') ? vadPath : `file://${vadPath}`,
          useGpu: Platform.OS === 'ios',
          nThreads: 4,
        });
        this._ready = true;
        console.log('[whisper] ready');
        return true;
      } catch (err) {
        console.warn('[whisper] init failed:', err?.message || err);
        this._ready = false;
        return false;
      } finally {
        this._loading = null;
      }
    })();

    return this._loading;
  }

  async startWake(onDetected, options = {}) {
    this._wakeCallback = onDetected || null;
    this._wakeWanted = true;
    this._wakeAcceptDirectAuth = !!options.acceptDirectAuth;
    const wakeOpts = { acceptDirectAuth: this._wakeAcceptDirectAuth };

    if (!(await this.ensureReady())) return false;
    if (this._transcriber) return true;

    try {
      const audioStream = new AudioPcmStreamAdapter();
      this._transcriber = new RealtimeTranscriber(
        {
          whisperContext: this._whisper,
          vadContext: this._vad,
          audioStream,
          fs: RNFS,
        },
        {
          audioSliceSec: 8,
          audioMinSec: 0.6,
          maxSlicesInMemory: 2,
          vadPreset: 'sensitive',
          autoSliceOnSpeechEnd: true,
          transcribeOptions: {
            language: getVoiceLangCode(),
            maxLen: 64,
          },
        },
        {
          onTranscribe: (event) => {
            if (!this._wakeWanted || this._isSpeakingGate()) return;
            const transcript = event?.data?.result || '';
            if (!shouldTriggerWake(transcript, wakeOpts)) return;
            const cb = this._wakeCallback;
            this.stopWake().finally(() => {
              cb?.(commandFromWakeTranscript(transcript, wakeOpts), {
                transcript,
                engine: 'whisper',
              });
            });
          },
          onError: (error) => {
            console.warn('[whisper] realtime error:', error);
          },
        }
      );

      await this._transcriber.start();
      return true;
    } catch (err) {
      console.warn('[whisper] wake start failed:', err?.message || err);
      this._transcriber = null;
      return false;
    }
  }

  async stopWake() {
    this._wakeWanted = false;
    this._wakeCallback = null;
    const t = this._transcriber;
    this._transcriber = null;
    if (!t) return;
    try {
      await t.stop();
    } catch {
      // ignore
    }
    try {
      await t.release?.();
    } catch {
      // ignore
    }
  }
}

export const whisperEngine = new WhisperEngine();
export default whisperEngine;
