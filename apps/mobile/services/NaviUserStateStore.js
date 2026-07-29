/**
 * On-device history of user state.
 *
 * STORAGE SHAPE
 *   navi/user-state.jsonl  — append-only history. One record per line: a header,
 *                            then samples, then aggregates once compacted.
 *   @navi/user_state       — small derived projection (consent, baseline, latest
 *                            sample, current trend, counts) for cheap reads.
 *   @navi/mini_games_results — owned by MiniGamesResultsService, merged in for
 *                            the snapshot and read for the baseline.
 *
 * WHY JSONL RATHER THAN A JSON BLOB
 *   Rewriting the whole history on every sample is O(history) per write, and the
 *   current filesystem API writes synchronously, so that cost lands on the JS
 *   thread and grows all day. Appending a line is flat, and a process kill can
 *   only corrupt the trailing line — which `load` skips instead of losing the
 *   entire file. The single full rewrite happens during compaction, on a
 *   schedule, not on the hot path.
 *
 * Storage and filesystem are injected so this module runs under plain Node for
 * its check script, mirroring createMiniGamesSessionStore.
 */

const {
  computeTrend,
  foldIntoHourly,
  foldIntoDaily,
  seedBaselineFromMiniGames,
  REFERENCES,
  AXES,
} = require('./calculations/userStateScoring');
const { loadResultsLocally, clearResultsLocally } = require('./MiniGamesResultsService');

const STORAGE_KEY = '@navi/user_state';
const HISTORY_FILE = 'user-state.jsonl';
const SNAPSHOT_FILE = 'navi-profile-snapshot.json';
const SCHEMA_VERSION = 1;

// About 2000 samples is a few days of real use at a 2-minute tick, which is the
// timescale "is this user getting worse" actually lives on. The first draft's
// 100 would have been ~3 hours, leaving trend detection with nothing but
// aggregates almost immediately.
const MAX_FULL_RESOLUTION_SAMPLES = 2000;
const DAILY_FOLD_AFTER_MS = 30 * 86400000;
const SNAPSHOT_RECENT_SAMPLES = 20;
// Below this there is no meaningful spread to z-score against.
const MIN_SAMPLES_FOR_LEARNED_BASELINE = 10;

/**
 * Serialise to ASCII-only JSON so the filesystem adapter can convert to bytes
 * one char at a time without needing TextEncoder.
 */
function toJsonLine(record) {
  const json = JSON.stringify(record).replace(/[\u007f-\uffff]/g, (character) =>
    `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
  return `${json}\n`;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function medianAbsoluteDeviation(values, centre) {
  if (!values.length) return null;
  return median(values.map((v) => Math.abs(v - centre)));
}

/**
 * Learn what "normal" looks like for THIS user, so a live reading can be judged
 * against their own history rather than an average human. Robust statistics
 * (median and MAD) because a single chaotic window must not move the reference.
 */
function learnSignalBaselines(samples) {
  if (!Array.isArray(samples) || samples.length < MIN_SAMPLES_FOR_LEARNED_BASELINE) return null;
  const learned = {};

  AXES.forEach((axis) => {
    const perKey = {};
    Object.keys(REFERENCES[axis]).forEach((key) => {
      const values = samples
        .map((sample) => sample && sample[axis] && sample[axis][key])
        .filter((value) => Number.isFinite(value));
      if (values.length < MIN_SAMPLES_FOR_LEARNED_BASELINE) return;
      const centre = median(values);
      perKey[key] = { median: centre, mad: medianAbsoluteDeviation(values, centre), n: values.length };
    });
    if (Object.keys(perKey).length) learned[axis] = perKey;
  });

  return Object.keys(learned).length ? learned : null;
}

function createNaviUserStateStore({
  storage,
  fs = null,
  now = () => Date.now(),
  platform = 'unknown',
  defaultConsent = false,
  logger = console,
  maxFullResolutionSamples = MAX_FULL_RESOLUTION_SAMPLES,
  dailyFoldAfterMs = DAILY_FOLD_AFTER_MS,
}) {
  let header = null;
  let samples = [];
  let hourly = [];
  let daily = [];
  let projection = null;
  let loaded = false;
  let skippedLines = 0;

  // Every mutation runs through this chain. The periodic tick, WebView messages
  // and native touches can all trigger a write at the same moment, and none of
  // them may interleave a read-modify-write against another.
  let queue = Promise.resolve();
  function enqueue(task) {
    const run = queue.then(task, task);
    queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  function freshHeader() {
    return { type: 'header', schemaVersion: SCHEMA_VERSION, platform, createdAt: now() };
  }

  function emptyProjection() {
    return {
      schemaVersion: SCHEMA_VERSION,
      consent: { detectionEnabled: defaultConsent, grantedAt: null, source: 'default' },
      baseline: null,
      learnedSignals: null,
      latest: null,
      trend: null,
      counts: null,
      lastAdaptationChangeAt: null,
      activeMsSinceAdaptationChange: 0,
    };
  }

  async function readProjection() {
    try {
      const raw = await storage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (!parsed) return emptyProjection();
      if (parsed.schemaVersion !== SCHEMA_VERSION) {
        logger.debug?.(
          `[UserState] projection schema ${parsed.schemaVersion} != ${SCHEMA_VERSION}, resetting projection`
        );
        return emptyProjection();
      }
      return { ...emptyProjection(), ...parsed };
    } catch (e) {
      logger.debug?.('[UserState] projection read failed, resetting:', e.message);
      return emptyProjection();
    }
  }

  async function writeProjection() {
    try {
      await storage.setItem(STORAGE_KEY, JSON.stringify(projection));
    } catch (e) {
      logger.debug?.('[UserState] projection write failed:', e.message);
    }
  }

  function counts() {
    const times = samples.map((s) => s.t).filter(Number.isFinite);
    return {
      samples: samples.length,
      hourlyAggregates: hourly.length,
      dailyAggregates: daily.length,
      firstSampleAt: times.length ? Math.min(...times) : null,
      lastSampleAt: times.length ? Math.max(...times) : null,
      totalActiveMs:
        samples.reduce((sum, s) => sum + (Number.isFinite(s.activeMs) ? s.activeMs : 0), 0) +
        hourly.reduce((sum, a) => sum + (Number.isFinite(a.activeMs) ? a.activeMs : 0), 0) +
        daily.reduce((sum, a) => sum + (Number.isFinite(a.activeMs) ? a.activeMs : 0), 0),
    };
  }

  function classify(records) {
    header = records.find((r) => r.type === 'header') || null;
    samples = records.filter((r) => r.type === 'sample');
    const aggregates = records.filter((r) => r.type === 'aggregate');
    hourly = aggregates.filter((a) => a.tier === 'hourly');
    daily = aggregates.filter((a) => a.tier === 'daily');
  }

  async function rewriteHistoryFile() {
    if (!fs) return;
    const lines = [header || freshHeader(), ...daily, ...hourly, ...samples].map(toJsonLine).join('');
    await fs.writeText(HISTORY_FILE, lines);
  }

  async function load() {
    if (loaded) return;
    projection = await readProjection();
    skippedLines = 0;

    const raw = fs ? await fs.readText(HISTORY_FILE) : null;
    if (!raw) {
      header = freshHeader();
      samples = [];
      hourly = [];
      daily = [];
      loaded = true;
      // Write the header now. If the first sample were appended to a
      // non-existent file, the next launch would find a headerless history and
      // treat the whole thing as a schema mismatch, silently discarding it.
      await rewriteHistoryFile();
      return;
    }

    const records = [];
    raw.split('\n').forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && parsed.type) records.push(parsed);
        else skippedLines++;
      } catch {
        // A kill during append leaves a partial trailing line. Losing it is the
        // designed worst case; the rest of the history is intact.
        skippedLines++;
      }
    });

    classify(records);

    if (!header || header.schemaVersion !== SCHEMA_VERSION) {
      logger.warn?.(
        `[UserState] history schema ${header ? header.schemaVersion : 'missing'} != ${SCHEMA_VERSION}, resetting history`
      );
      header = freshHeader();
      samples = [];
      hourly = [];
      daily = [];
      skippedLines = 0;
      await rewriteHistoryFile();
    }

    loaded = true;
  }

  /**
   * Fold overflow into hourly, then age hourly into daily, then rewrite once.
   *
   * Merging re-folds the existing aggregate alongside the new samples so counts
   * and time-weighted means stay correct across repeated compactions.
   */
  async function compactInternal() {
    let changed = false;

    if (samples.length > maxFullResolutionSamples) {
      const ordered = [...samples].sort((a, b) => (a.t || 0) - (b.t || 0));
      const overflow = ordered.slice(0, ordered.length - maxFullResolutionSamples);
      samples = ordered.slice(ordered.length - maxFullResolutionSamples);

      const merged = new Map(hourly.map((a) => [a.hourStart, a]));
      foldIntoHourly(overflow).forEach((aggregate) => {
        const existing = merged.get(aggregate.hourStart);
        merged.set(aggregate.hourStart, existing ? foldIntoHourly([existing, aggregate])[0] : aggregate);
      });
      hourly = [...merged.values()].sort((a, b) => a.hourStart - b.hourStart);
      changed = true;
    }

    const cutoff = now() - dailyFoldAfterMs;
    const stale = hourly.filter((a) => a.hourStart < cutoff);
    if (stale.length) {
      hourly = hourly.filter((a) => a.hourStart >= cutoff);
      const merged = new Map(daily.map((a) => [a.dayStart, a]));
      foldIntoDaily(stale).forEach((aggregate) => {
        const existing = merged.get(aggregate.dayStart);
        merged.set(aggregate.dayStart, existing ? foldIntoDaily([existing, aggregate])[0] : aggregate);
      });
      daily = [...merged.values()].sort((a, b) => a.dayStart - b.dayStart);
      changed = true;
    }

    if (changed) await rewriteHistoryFile();
    return changed;
  }

  function trendNow() {
    return computeTrend(samples, [...daily, ...hourly]);
  }

  async function refreshProjection() {
    projection.latest = samples.length ? samples[samples.length - 1] : null;
    projection.trend = trendNow();
    projection.counts = counts();
    const learned = learnSignalBaselines(samples);
    if (learned) projection.learnedSignals = learned;
    await writeProjection();
  }

  return {
    STORAGE_KEY,
    HISTORY_FILE,
    SNAPSHOT_FILE,
    SCHEMA_VERSION,

    /**
     * Called once at launch. Reports what it had to repair rather than failing
     * silently, since silent history loss is indistinguishable from a new user.
     */
    recoverIfNeeded() {
      return enqueue(async () => {
        loaded = false;
        await load();
        const repaired = skippedLines > 0;
        if (repaired) {
          logger.warn?.(`[UserState] dropped ${skippedLines} unreadable line(s), rewriting history`);
          await rewriteHistoryFile();
          skippedLines = 0;
        }
        await refreshProjection();
        return { repaired, samples: samples.length, hourly: hourly.length, daily: daily.length };
      });
    },

    appendSample(sample) {
      return enqueue(async () => {
        await load();
        if (!sample || sample.type !== 'sample') return null;
        samples.push(sample);
        if (fs) await fs.appendText(HISTORY_FILE, toJsonLine(sample));
        await compactInternal();
        await refreshProjection();
        return sample;
      });
    },

    getHistory() {
      return enqueue(async () => {
        await load();
        return { header, samples: [...samples], hourly: [...hourly], daily: [...daily] };
      });
    },

    getTrend() {
      return enqueue(async () => {
        await load();
        return trendNow();
      });
    },

    compact() {
      return enqueue(async () => {
        await load();
        const changed = await compactInternal();
        if (changed) await refreshProjection();
        return changed;
      });
    },

    getConsent() {
      return enqueue(async () => {
        await load();
        return projection.consent;
      });
    },

    setConsent(enabled, source = 'user') {
      return enqueue(async () => {
        await load();
        projection.consent = {
          detectionEnabled: !!enabled,
          grantedAt: enabled ? now() : null,
          source,
        };
        await writeProjection();
        return projection.consent;
      });
    },

    saveBaseline(baseline) {
      return enqueue(async () => {
        await load();
        projection.baseline = baseline || null;
        await writeProjection();
        return projection.baseline;
      });
    },

    /**
     * Derive and store the baseline from a mini-games aggregate. The controlled
     * onboarding test is a far better reference for "unusual for this user" than
     * any absolute threshold.
     */
    saveBaselineFromMiniGames(aggregate) {
      return enqueue(async () => {
        await load();
        projection.baseline = seedBaselineFromMiniGames(aggregate);
        await writeProjection();
        return projection.baseline;
      });
    },

    /**
     * What scoring should compare against: the mini-games baseline plus whatever
     * per-signal spread has been learned from this user's own samples.
     */
    getScoringBaseline() {
      return enqueue(async () => {
        await load();
        if (!projection.baseline && !projection.learnedSignals) return null;
        return { ...(projection.baseline || {}), signals: projection.learnedSignals || null };
      });
    },

    noteAdaptationChange(profileId) {
      return enqueue(async () => {
        await load();
        projection.lastAdaptationChangeAt = now();
        projection.activeMsSinceAdaptationChange = 0;
        projection.activeProfileId = profileId || null;
        await writeProjection();
        return projection.activeProfileId;
      });
    },

    getProjection() {
      return enqueue(async () => {
        await load();
        return { ...projection };
      });
    },

    /**
     * Everything the user has accumulated, in one readable document: the cached
     * mini-games session, the baseline derived from it, and the detection
     * history with its trend.
     */
    buildProfileSnapshot({ recentSamples = SNAPSHOT_RECENT_SAMPLES } = {}) {
      return enqueue(async () => {
        await load();
        const miniGames = await loadResultsLocally(storage);
        return {
          meta: {
            schemaVersion: SCHEMA_VERSION,
            generatedAt: now(),
            platform,
            userId: (miniGames && miniGames.latest && miniGames.latest.userId) || null,
          },
          consent: projection.consent,
          miniGames: miniGames
            ? { latest: miniGames.latest, previousSessions: miniGames.previousSessions || [] }
            : { latest: null, previousSessions: [] },
          baseline: projection.baseline,
          autoDetection: {
            counts: counts(),
            latest: samples.length ? samples[samples.length - 1] : null,
            trend: trendNow(),
            recentSamples: samples.slice(-recentSamples),
            hourly: [...hourly],
            daily: [...daily],
          },
        };
      });
    },

    async exportProfileSnapshot(options) {
      const snapshot = await this.buildProfileSnapshot(options);
      const text = JSON.stringify(snapshot, null, 2);
      if (fs) await fs.writeText(SNAPSHOT_FILE, text);
      if (typeof __DEV__ === 'undefined' || __DEV__) {
        logger.log?.(text);
      }
      return snapshot;
    },

    /**
     * The user-facing delete path. Clears the history file, the projection and
     * the cached mini-games results — everything derived from watching them.
     */
    deleteAllHistory() {
      return enqueue(async () => {
        if (fs) {
          await fs.deleteFile(HISTORY_FILE);
          await fs.deleteFile(SNAPSHOT_FILE);
        }
        try {
          await storage.removeItem(STORAGE_KEY);
        } catch (e) {
          logger.debug?.('[UserState] projection delete failed:', e.message);
        }
        await clearResultsLocally(storage);

        header = freshHeader();
        samples = [];
        hourly = [];
        daily = [];
        skippedLines = 0;
        projection = emptyProjection();
        loaded = true;
        return true;
      });
    },
  };
}

module.exports = {
  createNaviUserStateStore,
  learnSignalBaselines,
  toJsonLine,
  STORAGE_KEY,
  HISTORY_FILE,
  SNAPSHOT_FILE,
  SCHEMA_VERSION,
  MAX_FULL_RESOLUTION_SAMPLES,
};
