const assert = require('assert');
const {
  createNaviUserStateStore,
  learnSignalBaselines,
  toJsonLine,
  HISTORY_FILE,
  SNAPSHOT_FILE,
  STORAGE_KEY,
} = require('../NaviUserStateStore');
const {
  saveResultsLocally,
  loadResultsLocally,
  trimAggregate,
  RESULTS_STORAGE_KEY,
} = require('../MiniGamesResultsService');
const { buildStateSample } = require('../calculations/userStateScoring');
const realAggregate = require('../../mascot_mini_games_docs/output_salma.json');

const MINUTE = 60000;

function createFakeStorage() {
  const map = new Map();
  return {
    async getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    async setItem(key, value) {
      map.set(key, value);
    },
    async removeItem(key) {
      map.delete(key);
    },
    _map: map,
  };
}

function createFakeFs(initial = {}) {
  const files = new Map(Object.entries(initial));
  return {
    async exists(name) {
      return files.has(name);
    },
    async readText(name) {
      return files.has(name) ? files.get(name) : null;
    },
    async writeText(name, text) {
      files.set(name, text);
      return true;
    },
    async appendText(name, text) {
      files.set(name, (files.has(name) ? files.get(name) : '') + text);
      return true;
    },
    async deleteFile(name) {
      files.delete(name);
      return true;
    },
    _files: files,
  };
}

function sampleAt(t, score, activeMs = 2 * MINUTE, profileId = null) {
  return {
    type: 'sample',
    t,
    activeMs,
    changed: true,
    profileId,
    motor: { score, misTapRate: score * 4 },
    visual: { score },
    cognitive: { score },
    struggleScore: score,
  };
}

function lines(fs, name) {
  const raw = fs._files.get(name) || '';
  return raw.split('\n').filter((l) => l.trim());
}

async function run() {
  // --- a fresh store writes a header before any sample -------------------------

  {
    const storage = createFakeStorage();
    const fs = createFakeFs();
    const store = createNaviUserStateStore({ storage, fs, platform: 'ios' });

    await store.recoverIfNeeded();
    const headerLine = JSON.parse(lines(fs, HISTORY_FILE)[0]);
    assert.strictEqual(headerLine.type, 'header', 'the file starts with a header');
    assert.strictEqual(headerLine.schemaVersion, 1);
    assert.strictEqual(headerLine.platform, 'ios', 'platform lives on the header, not on every sample');
  }

  // --- concurrent appends are serialised ---------------------------------------

  {
    const storage = createFakeStorage();
    const fs = createFakeFs();
    const store = createNaviUserStateStore({ storage, fs, platform: 'android' });

    // Fired without awaiting individually: the tick, WebView messages and native
    // touches can all land in the same moment.
    await Promise.all([
      store.appendSample(sampleAt(1000, 0.1)),
      store.appendSample(sampleAt(2000, 0.2)),
      store.appendSample(sampleAt(3000, 0.3)),
      store.appendSample(sampleAt(4000, 0.4)),
      store.appendSample(sampleAt(5000, 0.5)),
    ]);

    const history = await store.getHistory();
    assert.strictEqual(history.samples.length, 5, 'no append may be lost to a race');
    assert.deepStrictEqual(
      history.samples.map((s) => s.t),
      [1000, 2000, 3000, 4000, 5000],
      'and order must be preserved'
    );
    assert.strictEqual(lines(fs, HISTORY_FILE).length, 6, 'header plus five sample lines');

    const projection = JSON.parse(storage._map.get(STORAGE_KEY));
    assert.strictEqual(projection.latest.t, 5000, 'the projection tracks the newest sample');
    assert.strictEqual(projection.counts.samples, 5);
    assert.strictEqual(projection.counts.totalActiveMs, 5 * 2 * MINUTE);
  }

  // --- a truncated trailing line costs only that line --------------------------

  {
    const storage = createFakeStorage();
    const good =
      toJsonLine({ type: 'header', schemaVersion: 1, platform: 'ios', createdAt: 1 }) +
      toJsonLine(sampleAt(1000, 0.1)) +
      toJsonLine(sampleAt(2000, 0.2));
    // Simulate a process kill part-way through an append.
    const fs = createFakeFs({ [HISTORY_FILE]: `${good}{"type":"sample","t":3000,"activeM` });
    const store = createNaviUserStateStore({ storage, fs, logger: { warn() {}, debug() {}, log() {} } });

    const result = await store.recoverIfNeeded();
    assert.strictEqual(result.repaired, true, 'recovery reports that it had to repair');
    assert.strictEqual(result.samples, 2, 'the two intact samples survive');
    assert.strictEqual(lines(fs, HISTORY_FILE).length, 3, 'the file is rewritten without the partial line');
    const reread = await store.getHistory();
    assert.strictEqual(reread.samples.length, 2);
  }

  // --- a schema mismatch resets instead of misreading ---------------------------

  {
    const storage = createFakeStorage();
    const warnings = [];
    const fs = createFakeFs({
      [HISTORY_FILE]:
        toJsonLine({ type: 'header', schemaVersion: 99, platform: 'ios', createdAt: 1 }) +
        toJsonLine({ type: 'sample', t: 1000, activeMs: 1000, somethingOld: true }),
    });
    const store = createNaviUserStateStore({
      storage,
      fs,
      logger: { warn: (m) => warnings.push(m), debug() {}, log() {} },
    });

    const result = await store.recoverIfNeeded();
    assert.strictEqual(result.samples, 0, 'old-shape samples are discarded, not reinterpreted');
    assert.ok(
      warnings.some((w) => String(w).includes('99')),
      'and the reason is logged rather than failing silently'
    );
  }

  // --- compaction preserves counts and time-weighted means ---------------------

  {
    const storage = createFakeStorage();
    const fs = createFakeFs();
    const store = createNaviUserStateStore({
      storage,
      fs,
      maxFullResolutionSamples: 4,
      now: () => 10 * 3600000,
    });

    // Six samples inside one hour: two must fold into a single hourly aggregate.
    for (let i = 0; i < 6; i++) {
      await store.appendSample(sampleAt(1000 + i * 1000, i < 2 ? 0.5 : 0.1));
    }

    const history = await store.getHistory();
    assert.strictEqual(history.samples.length, 4, 'the full-resolution tier is capped');
    assert.strictEqual(history.hourly.length, 1, 'the overflow folded into one hourly bucket');
    assert.strictEqual(history.hourly[0].sampleCount, 2, 'no sample is lost in the fold, only resolution');
    assert.strictEqual(history.hourly[0].struggleScore, 0.5, 'the folded mean is correct');
    assert.strictEqual(history.hourly[0].activeMs, 2 * 2 * MINUTE, 'active time is carried, not dropped');
    assert.ok(
      Number.isFinite(history.hourly[0].motor.score),
      'aggregates keep the same field set so trend still sees every axis'
    );
    assert.ok(Number.isFinite(history.hourly[0].motor.misTapRate));

    const projection = JSON.parse(storage._map.get(STORAGE_KEY));
    assert.strictEqual(projection.counts.samples, 4);
    assert.strictEqual(projection.counts.hourlyAggregates, 1);
    assert.strictEqual(
      projection.counts.totalActiveMs,
      6 * 2 * MINUTE,
      'total active time survives compaction exactly'
    );

    // Repeated compaction must merge into the existing bucket, not duplicate it.
    await store.appendSample(sampleAt(9000, 0.1));
    await store.appendSample(sampleAt(10000, 0.1));
    const after = await store.getHistory();
    assert.strictEqual(after.hourly.length, 1, 'the same hour stays one bucket');
    assert.strictEqual(after.hourly[0].sampleCount, 4, 'and accumulates the newly folded samples');
  }

  // --- hourly ages into daily --------------------------------------------------

  {
    const storage = createFakeStorage();
    const fs = createFakeFs();
    let clock = 40 * 86400000;
    const store = createNaviUserStateStore({
      storage,
      fs,
      maxFullResolutionSamples: 1,
      dailyFoldAfterMs: 86400000,
      now: () => clock,
    });

    await store.appendSample(sampleAt(1 * 3600000, 0.4));
    await store.appendSample(sampleAt(2 * 3600000, 0.4));
    await store.appendSample(sampleAt(clock, 0.4));

    const history = await store.getHistory();
    assert.ok(history.daily.length >= 1, 'aggregates older than the cutoff fold into daily');
    assert.strictEqual(history.daily[0].tier, 'daily');
    assert.ok(history.daily[0].sampleCount >= 2, 'daily keeps the sample count from below it');
  }

  // --- trend reaches the projection -------------------------------------------

  {
    const storage = createFakeStorage();
    const fs = createFakeFs();
    const store = createNaviUserStateStore({ storage, fs });

    for (let i = 0; i < 6; i++) {
      await store.appendSample(sampleAt(1000 + i * 10 * MINUTE, i < 3 ? 0.1 : 0.6, 10 * MINUTE));
    }
    const trend = await store.getTrend();
    assert.ok(trend, 'a trend is available once there is evidence on both sides');
    assert.strictEqual(trend.direction, 'worsening');

    const projection = JSON.parse(storage._map.get(STORAGE_KEY));
    assert.strictEqual(projection.trend.direction, 'worsening', 'and it is cached for cheap reads');
  }

  // --- consent ----------------------------------------------------------------

  {
    const storage = createFakeStorage();
    const store = createNaviUserStateStore({ storage, fs: createFakeFs(), defaultConsent: false });
    const initial = await store.getConsent();
    assert.strictEqual(initial.detectionEnabled, false, 'detection is off until allowed');
    assert.strictEqual(initial.source, 'default');

    const granted = await store.setConsent(true, 'user');
    assert.strictEqual(granted.detectionEnabled, true);
    assert.ok(Number.isFinite(granted.grantedAt), 'consent records when it was given');

    const revoked = await store.setConsent(false, 'user');
    assert.strictEqual(revoked.grantedAt, null, 'revoking clears the grant timestamp');
  }

  // --- non-ASCII round-trips through the ASCII-safe encoding -------------------

  {
    const storage = createFakeStorage();
    const fs = createFakeFs();
    const store = createNaviUserStateStore({ storage, fs });
    const withAccents = { ...sampleAt(1000, 0.2), surfaces: ['Défi de lecture'] };
    await store.appendSample(withAccents);

    const raw = fs._files.get(HISTORY_FILE);
    assert.ok(!/[^\x00-\x7F]/.test(raw), 'the written file is pure ASCII, so byte conversion is exact');
    assert.ok(raw.includes('\\u00e9'), 'non-ASCII is escaped rather than dropped');

    const reopened = createNaviUserStateStore({ storage, fs });
    const history = await reopened.getHistory();
    assert.strictEqual(history.samples[0].surfaces[0], 'Défi de lecture', 'and it round-trips intact');
  }

  // --- the mini-games cache ----------------------------------------------------

  {
    const storage = createFakeStorage();
    assert.strictEqual(await loadResultsLocally(storage), null, 'nothing cached yet');

    await saveResultsLocally(realAggregate, storage);
    const cached = await loadResultsLocally(storage);
    assert.strictEqual(cached.latest.sessionId, realAggregate.sessionId, 'the full session is cached');
    assert.strictEqual(cached.latest.games.length, 4);
    assert.ok(
      cached.latest.games[0].data.deviationSamples.length > 0,
      'the newest session keeps its raw per-round arrays'
    );
    assert.deepStrictEqual(cached.previousSessions, [], 'and there is nothing older yet');

    // A replayed onboarding pushes the old session down, trimmed.
    await saveResultsLocally({ ...realAggregate, sessionId: 'second-run' }, storage);
    const afterReplay = await loadResultsLocally(storage);
    assert.strictEqual(afterReplay.latest.sessionId, 'second-run');
    assert.strictEqual(afterReplay.previousSessions.length, 1);
    assert.strictEqual(
      afterReplay.previousSessions[0].games[0].data.deviationSamples,
      undefined,
      'older sessions drop their raw arrays so the key cannot grow without bound'
    );
    assert.ok(
      Number.isFinite(afterReplay.previousSessions[0].games[0].data.dragPrecision),
      'but keep every summary figure'
    );

    const trimmed = trimAggregate(realAggregate);
    assert.strictEqual(trimmed.games[1].data.perRoundSamples, undefined);
    assert.strictEqual(trimmed.games[1].data.readingComfortScore, realAggregate.games[1].data.readingComfortScore);
  }

  // --- baseline and the combined snapshot -------------------------------------

  {
    const storage = createFakeStorage();
    const fs = createFakeFs();
    const logged = [];
    const store = createNaviUserStateStore({
      storage,
      fs,
      platform: 'ios',
      now: () => 1785331200000,
      logger: { log: (m) => logged.push(m), warn() {}, debug() {} },
    });

    await saveResultsLocally(realAggregate, storage);
    const baseline = await store.saveBaselineFromMiniGames(realAggregate);
    assert.strictEqual(baseline.motor.tremorAmplitudeDeg, 8.458, 'the baseline comes from the real session');

    for (let i = 0; i < 12; i++) {
      await store.appendSample(sampleAt(1000 + i * 2 * MINUTE, 0.2 + (i % 3) * 0.05));
    }

    const snapshot = await store.exportProfileSnapshot();

    assert.strictEqual(snapshot.meta.schemaVersion, 1);
    assert.strictEqual(snapshot.meta.platform, 'ios');
    assert.strictEqual(snapshot.meta.userId, realAggregate.userId, 'the snapshot knows whose profile it is');
    assert.ok(snapshot.consent, 'consent state is part of the exported document');
    assert.strictEqual(snapshot.miniGames.latest.sessionId, realAggregate.sessionId);
    assert.strictEqual(snapshot.miniGames.latest.games.length, 4);
    assert.strictEqual(snapshot.baseline.motor.tremorFrequencyHz, 5.5);
    assert.strictEqual(snapshot.autoDetection.counts.samples, 12);
    assert.ok(snapshot.autoDetection.latest, 'the latest sample is included');
    assert.ok(snapshot.autoDetection.recentSamples.length > 0, 'as are the recent full-resolution samples');
    assert.ok(snapshot.autoDetection.trend, 'and the trend');

    const asText = JSON.stringify(snapshot);
    assert.ok(!asText.includes('NaN'), 'no NaN may reach the exported document');
    assert.ok(!asText.includes('undefined'), 'nor any stringified undefined');

    assert.ok(fs._files.get(SNAPSHOT_FILE), 'the snapshot is written to disk');
    const fromDisk = JSON.parse(fs._files.get(SNAPSHOT_FILE));
    assert.strictEqual(fromDisk.miniGames.latest.sessionId, realAggregate.sessionId, 'and is readable back');
    assert.strictEqual(logged.length, 1, 'and logged once for dev inspection');

    // With enough samples the store learns this user's own spread.
    const scoringBaseline = await store.getScoringBaseline();
    assert.ok(scoringBaseline.signals, 'per-signal medians are learned from the user’s own history');
    assert.ok(
      Number.isFinite(scoringBaseline.signals.motor.misTapRate.median),
      'so live readings can be judged against their normal, not an average human'
    );
  }

  // --- a skipped onboarding degrades honestly ----------------------------------

  {
    const storage = createFakeStorage();
    const fs = createFakeFs();
    const store = createNaviUserStateStore({ storage, fs, logger: { log() {}, warn() {}, debug() {} } });
    const skipped = {
      sessionId: 'skipped',
      userId: 'u1',
      startedAt: 1,
      completedAt: 2,
      games: realAggregate.games.map((g) => ({ ...g, completed: false, skipped: true, data: {} })),
    };
    await saveResultsLocally(skipped, storage);
    const baseline = await store.saveBaselineFromMiniGames(skipped);
    assert.deepStrictEqual(baseline.coverage, { gamesPlayed: 0, gamesSkipped: 4 });
    assert.strictEqual(baseline.priors.motor, null, 'no fabricated priors for games never played');

    const snapshot = await store.buildProfileSnapshot();
    assert.strictEqual(snapshot.baseline.coverage.gamesPlayed, 0, 'coverage records how much of it is real');
    assert.strictEqual(snapshot.autoDetection.counts.samples, 0);
    assert.strictEqual(snapshot.autoDetection.trend, null, 'and no trend is invented from nothing');
  }

  // --- a read-only window never produces NaN ----------------------------------

  {
    const storage = createFakeStorage();
    const fs = createFakeFs();
    const store = createNaviUserStateStore({ storage, fs });
    const readingOnly = buildStateSample({
      t: 1000,
      activeMs: 2 * MINUTE,
      signals: { motor: {}, visual: {}, cognitive: {} },
    });
    await store.appendSample(readingOnly);
    const history = await store.getHistory();
    assert.strictEqual(history.samples[0].struggleScore, 0, 'reading without touching scores exactly 0');
    assert.ok(!JSON.stringify(history.samples[0]).includes('NaN'));
  }

  // --- the delete path ---------------------------------------------------------

  {
    const storage = createFakeStorage();
    const fs = createFakeFs();
    const store = createNaviUserStateStore({ storage, fs, logger: { log() {}, warn() {}, debug() {} } });
    await saveResultsLocally(realAggregate, storage);
    await store.saveBaselineFromMiniGames(realAggregate);
    await store.appendSample(sampleAt(1000, 0.3));
    await store.exportProfileSnapshot();

    await store.deleteAllHistory();

    assert.strictEqual(fs._files.has(HISTORY_FILE), false, 'the history file is gone');
    assert.strictEqual(fs._files.has(SNAPSHOT_FILE), false, 'and so is the exported snapshot');
    assert.strictEqual(storage._map.has(STORAGE_KEY), false, 'the projection is gone');
    assert.strictEqual(storage._map.has(RESULTS_STORAGE_KEY), false, 'and the cached mini-games results too');

    const history = await store.getHistory();
    assert.strictEqual(history.samples.length, 0, 'and memory is reset, not just disk');
  }

  // --- learned baselines need enough evidence ----------------------------------

  assert.strictEqual(learnSignalBaselines([]), null, 'no samples means nothing learned');
  assert.strictEqual(
    learnSignalBaselines([sampleAt(1, 0.2), sampleAt(2, 0.3)]),
    null,
    'two samples are not a baseline'
  );

  console.log('naviUserStateStore.check.js: OK');
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
