import { describe, expect, it } from 'vitest';
import {
  ALL_BUCKET_KEYS,
  APP_VERSION,
  BACKUP_PREFIX,
  DATA_KEY,
  DEFAULT_SETTINGS,
  SCHEMA_VERSION,
  STORAGE_PREFIX,
  addDays,
  addManualGroup,
  applySessionResult,
  bucketKeyForResult,
  chronoKey,
  clearData,
  computeStats,
  computeStreak,
  createDefaultData,
  exportData,
  isBetterRecord,
  isValidDateKey,
  loadData,
  saveData,
  timedKey,
  toDateKey,
} from '../src/storage';
import type { BestRecord, DayStats, StorageLike, StoredData, TimedBest } from '../src/storage';
import type { SessionResult } from '../src/engine';
import { PREFERENCES_KEY } from '../src/preferences';

class MemoryStorage implements StorageLike {
  private readonly values = new Map<string, string>();
  throwOnGet = false;
  throwOnSet = false;
  throwOnRemove = false;

  get length(): number {
    return this.values.size;
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  getItem(key: string): string | null {
    if (this.throwOnGet) throw new Error('blocked');
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.throwOnSet) throw new Error('quota');
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    if (this.throwOnRemove) throw new Error('remove denied');
    this.values.delete(key);
  }

  seed(key: string, value: string): void {
    this.values.set(key, value);
  }

  keys(): string[] {
    return [...this.values.keys()];
  }
}

function dateMs(year: number, month: number, day: number, hour = 12, minute = 0): number {
  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
}

function chronoResult(overrides: Partial<SessionResult> = {}): SessionResult {
  return {
    mode: 'chrono',
    difficulty: 5,
    timedDuration: null,
    startedAt: 1000,
    finishedAt: dateMs(2026, 1, 10, 12),
    rounds: 1,
    totalTimeMs: 12000,
    roundRecords: [{ timeMs: 12000, errors: 0 }],
    correctClicks: 25,
    errors: 0,
    accuracy: 1,
    averageRoundTimeMs: 12000,
    ...overrides,
  };
}

function timedResult(overrides: Partial<SessionResult> = {}): SessionResult {
  return {
    mode: 'timed',
    difficulty: 5,
    timedDuration: 30,
    startedAt: 1000,
    finishedAt: dateMs(2026, 1, 10, 13),
    rounds: 2,
    totalTimeMs: 30000,
    roundRecords: [
      { timeMs: 4000, errors: 0 },
      { timeMs: 5000, errors: 2 },
    ],
    correctClicks: 48,
    errors: 2,
    accuracy: 48 / 50,
    averageRoundTimeMs: 4500,
    ...overrides,
  };
}

function makeDays(entries: Record<string, number>): Record<string, DayStats> {
  return Object.fromEntries(
    Object.entries(entries).map(([key, groups]) => [key, { groups, manualGroups: 0, best: {} }]),
  );
}

function corrupt(data: StoredData, mutate: (copy: StoredData) => void): StoredData {
  const copy = JSON.parse(JSON.stringify(data)) as StoredData;
  mutate(copy);
  return copy;
}

describe('constants, defaults and bucket keys', () => {
  it('defines versioned localStorage keys and defaults', () => {
    expect(SCHEMA_VERSION).toBe(1);
    expect(APP_VERSION).toBe('0.2.7');
    expect(STORAGE_PREFIX).toBe('schulte.v1.');
    expect(DATA_KEY).toBe('schulte.v1.data');
    expect(BACKUP_PREFIX).toBe('schulte.v1.backup.');
    expect(DEFAULT_SETTINGS).toEqual({
      mode: 'chrono',
      difficulty: 5,
      timedDuration: 30,
      prepSeconds: 3,
      dailyGoal: 3,
      manualMakeupEnabled: false,
    });
  });

  it('has 21 unique best/recent buckets', () => {
    expect(ALL_BUCKET_KEYS).toHaveLength(21);
    expect(new Set(ALL_BUCKET_KEYS).size).toBe(21);
    expect(ALL_BUCKET_KEYS).toContain(chronoKey(3));
    expect(ALL_BUCKET_KEYS).toContain(chronoKey(5));
    expect(ALL_BUCKET_KEYS).toContain(chronoKey(7));
    expect(ALL_BUCKET_KEYS).toContain(timedKey(5, 30));
    expect(ALL_BUCKET_KEYS).toContain(timedKey(7, 120));
    expect(ALL_BUCKET_KEYS).not.toContain('timed:5:20');
    expect(bucketKeyForResult({ mode: 'chrono', difficulty: 3, timedDuration: null })).toBe(
      'chrono:3',
    );
    expect(bucketKeyForResult({ mode: 'timed', difficulty: 7, timedDuration: 90 })).toBe(
      'timed:7:90',
    );
  });

  it('creates independent default data with optional setting overrides', () => {
    const first = createDefaultData();
    const second = createDefaultData({ difficulty: 7, mode: 'timed', dailyGoal: 5 });
    expect(first.schemaVersion).toBe(1);
    expect(first.settings).toEqual(DEFAULT_SETTINGS);
    expect(first.days).toEqual({});
    expect(first.best).toEqual({});
    expect(Object.keys(first.recent)).toHaveLength(21);
    for (const key of ALL_BUCKET_KEYS) expect(first.recent[key]).toEqual([]);
    expect(second.settings).toMatchObject({
      mode: 'timed',
      difficulty: 7,
      dailyGoal: 5,
      prepSeconds: 3,
    });
    first.recent['chrono:5']!.push({
      at: 1,
      mode: 'chrono',
      difficulty: 5,
      timedDuration: null,
      totalTimeMs: 1,
      rounds: 1,
      correctClicks: 25,
      errors: 0,
      accuracy: 1,
      averageRoundTimeMs: 1,
    });
    first.days['2026-01-01'] = { groups: 1, manualGroups: 0, best: {} };
    expect(createDefaultData().recent['chrono:5']).toEqual([]);
    expect(createDefaultData().days).toEqual({});
  });
});

describe('best-record comparison', () => {
  it('compares chrono records by strict improvement and keeps ties', () => {
    expect(isBetterRecord({ mode: 'chrono', timeMs: 100, achievedAt: 2 }, undefined)).toBe(true);
    expect(
      isBetterRecord(
        { mode: 'chrono', timeMs: 100, achievedAt: 2 },
        { mode: 'chrono', timeMs: 200, achievedAt: 1 },
      ),
    ).toBe(true);
    expect(
      isBetterRecord(
        { mode: 'chrono', timeMs: 200, achievedAt: 2 },
        { mode: 'chrono', timeMs: 200, achievedAt: 1 },
      ),
    ).toBe(false);
    expect(
      isBetterRecord(
        { mode: 'chrono', timeMs: 300, achievedAt: 2 },
        { mode: 'chrono', timeMs: 200, achievedAt: 1 },
      ),
    ).toBe(false);
  });

  it('compares timed records by rounds, then accuracy, then average round time', () => {
    const base: TimedBest = {
      mode: 'timed',
      rounds: 2,
      accuracy: 0.8,
      averageRoundTimeMs: 4000,
      achievedAt: 1,
    };
    const candidate = (overrides: Partial<TimedBest> = {}): BestRecord => ({
      ...base,
      ...overrides,
    });
    expect(isBetterRecord(candidate({ rounds: 3 }), base)).toBe(true);
    expect(isBetterRecord(candidate({ rounds: 1, accuracy: 1, averageRoundTimeMs: 1 }), base)).toBe(
      false,
    );
    expect(isBetterRecord(candidate({ accuracy: 0.9 }), base)).toBe(true);
    expect(isBetterRecord(candidate({ accuracy: 0.7, averageRoundTimeMs: 1 }), base)).toBe(false);
    expect(isBetterRecord(candidate({ averageRoundTimeMs: 3000 }), base)).toBe(true);
    expect(isBetterRecord(candidate({ averageRoundTimeMs: 4000 }), base)).toBe(false);
    expect(isBetterRecord(candidate({ averageRoundTimeMs: 5000 }), base)).toBe(false);
    expect(isBetterRecord(candidate({ averageRoundTimeMs: null }), base)).toBe(false);
    expect(isBetterRecord(base, { ...base, averageRoundTimeMs: null })).toBe(true);
    expect(isBetterRecord(base, base)).toBe(false);
  });

  it('treats missing accuracy as the lowest accuracy', () => {
    const base: TimedBest = {
      mode: 'timed',
      rounds: 1,
      accuracy: null,
      averageRoundTimeMs: null,
      achievedAt: 1,
    };
    expect(
      isBetterRecord(
        { mode: 'timed', rounds: 1, accuracy: 0, averageRoundTimeMs: null, achievedAt: 2 },
        base,
      ),
    ).toBe(true);
    expect(
      isBetterRecord(
        { mode: 'timed', rounds: 1, accuracy: null, averageRoundTimeMs: null, achievedAt: 2 },
        { ...base, accuracy: 0.2 },
      ),
    ).toBe(false);
    expect(
      isBetterRecord(
        { mode: 'timed', rounds: 1, accuracy: 0.5, averageRoundTimeMs: null, achievedAt: 2 },
        { ...base, accuracy: 0.5, averageRoundTimeMs: null },
      ),
    ).toBe(false);
  });

  it('does not compare across modes', () => {
    const timed: TimedBest = {
      mode: 'timed',
      rounds: 0,
      accuracy: null,
      averageRoundTimeMs: null,
      achievedAt: 1,
    };
    expect(isBetterRecord({ mode: 'chrono', timeMs: 1, achievedAt: 2 }, timed)).toBe(false);
    expect(isBetterRecord(timed, { mode: 'chrono', timeMs: 1, achievedAt: 1 })).toBe(false);
  });
});

describe('applySessionResult', () => {
  it('records a chrono group, day, bucket best and recent entry immutably', () => {
    const original = createDefaultData();
    const before = JSON.stringify(original);
    const result = chronoResult({ finishedAt: dateMs(2026, 1, 10, 12), totalTimeMs: 12000 });
    const summary = applySessionResult(original, result);
    expect(JSON.stringify(original)).toBe(before);
    expect(summary.key).toBe('chrono:5');
    expect(summary.isNewBest).toBe(true);
    expect(summary.isNewDayBest).toBe(true);
    expect(summary.record).toMatchObject({
      at: result.finishedAt,
      mode: 'chrono',
      difficulty: 5,
      timedDuration: null,
      totalTimeMs: 12000,
    });
    expect(summary.data.best['chrono:5']).toEqual({
      mode: 'chrono',
      timeMs: 12000,
      achievedAt: result.finishedAt,
    });
    expect(summary.data.days['2026-01-10']).toEqual({
      groups: 1,
      manualGroups: 0,
      best: { 'chrono:5': { mode: 'chrono', timeMs: 12000, achievedAt: result.finishedAt } },
    });
    expect(summary.data.recent['chrono:5']).toEqual([summary.record]);
    expect(summary.data.recent['chrono:3']).toEqual([]);
  });

  it('keeps ties and slower times out of bests while still adding a group and recent entry', () => {
    const first = applySessionResult(
      createDefaultData(),
      chronoResult({ finishedAt: dateMs(2026, 1, 10, 12), totalTimeMs: 12000 }),
    );
    const slowerAt = dateMs(2026, 1, 10, 12, 5);
    const slower = applySessionResult(
      first.data,
      chronoResult({ finishedAt: slowerAt, totalTimeMs: 15000 }),
    );
    expect(slower.isNewBest).toBe(false);
    expect(slower.isNewDayBest).toBe(false);
    expect(slower.data.best['chrono:5']?.achievedAt).toBe(first.record.at);
    expect(slower.data.days['2026-01-10']?.groups).toBe(2);
    expect(slower.data.days['2026-01-10']?.best['chrono:5']?.achievedAt).toBe(first.record.at);
    expect(slower.data.recent['chrono:5']?.map((item) => item.totalTimeMs)).toEqual([15000, 12000]);

    const tied = applySessionResult(
      slower.data,
      chronoResult({ finishedAt: dateMs(2026, 1, 10, 12, 10), totalTimeMs: 12000 }),
    );
    expect(tied.isNewBest).toBe(false);
    expect(tied.isNewDayBest).toBe(false);
    expect(tied.data.best['chrono:5']?.achievedAt).toBe(first.record.at);
    expect(tied.data.recent['chrono:5']).toHaveLength(3);
  });

  it('updates both global and day bests on a faster result', () => {
    const first = applySessionResult(
      createDefaultData(),
      chronoResult({ finishedAt: dateMs(2026, 1, 10, 12), totalTimeMs: 12000 }),
    );
    const fasterAt = dateMs(2026, 1, 10, 12, 30);
    const faster = applySessionResult(
      first.data,
      chronoResult({ finishedAt: fasterAt, totalTimeMs: 9000 }),
    );
    expect(faster.isNewBest).toBe(true);
    expect(faster.isNewDayBest).toBe(true);
    expect(faster.data.best['chrono:5']).toEqual({
      mode: 'chrono',
      timeMs: 9000,
      achievedAt: fasterAt,
    });
    expect(faster.data.days['2026-01-10']?.best['chrono:5']).toEqual({
      mode: 'chrono',
      timeMs: 9000,
      achievedAt: fasterAt,
    });
    expect(faster.data.days['2026-01-10']?.groups).toBe(2);
    expect(faster.data.recent['chrono:5']?.[0]?.totalTimeMs).toBe(9000);
  });

  it('isolates buckets by mode, difficulty and duration, and days by local date', () => {
    const dayOne = dateMs(2026, 1, 10, 12);
    let data = createDefaultData();
    data = applySessionResult(
      data,
      chronoResult({ finishedAt: dayOne, difficulty: 3, totalTimeMs: 7000 }),
    ).data;
    data = applySessionResult(
      data,
      chronoResult({ finishedAt: dayOne, difficulty: 7, totalTimeMs: 30000 }),
    ).data;
    data = applySessionResult(
      data,
      timedResult({ finishedAt: dayOne, difficulty: 5, timedDuration: 30, rounds: 2 }),
    ).data;
    data = applySessionResult(
      data,
      timedResult({ finishedAt: dayOne, difficulty: 5, timedDuration: 60, rounds: 3 }),
    ).data;
    const dayTwo = dateMs(2026, 1, 11, 9);
    data = applySessionResult(
      data,
      chronoResult({ finishedAt: dayTwo, difficulty: 5, totalTimeMs: 11000 }),
    ).data;

    expect(data.best['chrono:3']?.mode).toBe('chrono');
    expect(data.best['chrono:7']?.mode).toBe('chrono');
    expect(data.best['timed:5:30']?.mode).toBe('timed');
    expect(data.best['timed:5:60']?.mode).toBe('timed');
    expect(data.best['chrono:5']?.mode).toBe('chrono');
    expect(data.recent['chrono:3']).toHaveLength(1);
    expect(data.recent['chrono:7']).toHaveLength(1);
    expect(data.recent['timed:5:30']).toHaveLength(1);
    expect(data.recent['timed:5:60']).toHaveLength(1);
    expect(data.days['2026-01-10']?.groups).toBe(4);
    expect(data.days['2026-01-11']?.groups).toBe(1);
    expect(Object.keys(data.days['2026-01-10']?.best ?? {})).toHaveLength(4);
    expect(Object.keys(data.days['2026-01-11']?.best ?? {})).toEqual(['chrono:5']);
    expect(data.days['2026-01-11']?.best['chrono:5']?.achievedAt).toBe(dayTwo);
    expect(data.days['2026-01-10']?.best['chrono:5']).toBeUndefined();
    expect(data.days['2026-01-10']?.best['chrono:3']?.achievedAt).toBe(dayOne);
  });

  it('compares timed sessions using rounds, accuracy and average time and stores the metrics', () => {
    const at = dateMs(2026, 1, 10, 13);
    const first = applySessionResult(
      createDefaultData(),
      timedResult({ finishedAt: at, rounds: 2, accuracy: 0.8, averageRoundTimeMs: 5000 }),
    );
    expect(first.isNewBest).toBe(true);
    expect(first.data.best['timed:5:30']).toEqual({
      mode: 'timed',
      rounds: 2,
      accuracy: 0.8,
      averageRoundTimeMs: 5000,
      achievedAt: at,
    });
    const worse = applySessionResult(
      first.data,
      timedResult({
        finishedAt: at + 1000,
        rounds: 2,
        accuracy: 0.7,
        averageRoundTimeMs: 2000,
      }),
    );
    expect(worse.isNewBest).toBe(false);
    expect(worse.isNewDayBest).toBe(false);
    const better = applySessionResult(
      first.data,
      timedResult({
        finishedAt: at + 2000,
        rounds: 2,
        accuracy: 0.9,
        averageRoundTimeMs: 6000,
      }),
    );
    expect(better.isNewBest).toBe(true);
    expect(better.data.best['timed:5:30']).toMatchObject({
      rounds: 2,
      accuracy: 0.9,
      achievedAt: at + 2000,
    });
    expect(better.data.days['2026-01-10']?.groups).toBe(2);
    const faster = applySessionResult(
      better.data,
      timedResult({
        finishedAt: at + 3000,
        rounds: 2,
        accuracy: 0.9,
        averageRoundTimeMs: 5500,
      }),
    );
    expect(faster.isNewBest).toBe(true);
    const fasterBest = faster.data.best['timed:5:30'];
    expect(fasterBest?.mode).toBe('timed');
    if (fasterBest?.mode === 'timed') expect(fasterBest.averageRoundTimeMs).toBe(5500);
  });

  it('records a zero-round timed result with null accuracy and average', () => {
    const at = dateMs(2026, 1, 10, 13);
    const zero = timedResult({
      finishedAt: at,
      rounds: 0,
      totalTimeMs: 15000,
      timedDuration: 15,
      roundRecords: [],
      correctClicks: 0,
      errors: 0,
      accuracy: null,
      averageRoundTimeMs: null,
    });
    const summary = applySessionResult(createDefaultData(), zero);
    expect(summary.key).toBe('timed:5:15');
    expect(summary.isNewBest).toBe(true);
    expect(summary.data.best['timed:5:15']).toEqual({
      mode: 'timed',
      rounds: 0,
      accuracy: null,
      averageRoundTimeMs: null,
      achievedAt: at,
    });
    expect(summary.data.days['2026-01-10']?.groups).toBe(1);
    expect(summary.data.recent['timed:5:15']).toEqual([
      {
        at,
        mode: 'timed',
        difficulty: 5,
        timedDuration: 15,
        totalTimeMs: 15000,
        rounds: 0,
        correctClicks: 0,
        errors: 0,
        accuracy: null,
        averageRoundTimeMs: null,
      },
    ]);
    const better = applySessionResult(
      summary.data,
      timedResult({
        finishedAt: at + 1000,
        timedDuration: 15,
        rounds: 0,
        totalTimeMs: 15000,
        roundRecords: [],
        correctClicks: 1,
        errors: 1,
        accuracy: 0.5,
        averageRoundTimeMs: null,
      }),
    );
    expect(better.isNewBest).toBe(true);
    const zeroBest = better.data.best['timed:5:15'];
    expect(zeroBest?.mode).toBe('timed');
    if (zeroBest?.mode === 'timed') {
      expect(zeroBest.rounds).toBe(0);
      expect(zeroBest.accuracy).toBe(0.5);
    }
  });

  it('keeps only the ten most recent entries per bucket, newest first', () => {
    const base = dateMs(2026, 1, 10, 12);
    let data = createDefaultData();
    for (let index = 0; index < 12; index += 1) {
      const result = chronoResult({
        finishedAt: base + index * 1000,
        totalTimeMs: 20000 - index * 500,
      });
      data = applySessionResult(data, result).data;
    }
    const recent = data.recent['chrono:5'] ?? [];
    expect(recent).toHaveLength(10);
    expect(recent[0]?.at).toBe(base + 11000);
    expect(recent[0]?.totalTimeMs).toBe(14500);
    expect(recent[9]?.at).toBe(base + 2000);
    expect(recent[9]?.totalTimeMs).toBe(19000);
    expect(data.best['chrono:5']).toEqual({
      mode: 'chrono',
      timeMs: 14500,
      achievedAt: base + 11000,
    });
    expect(data.days['2026-01-10']?.groups).toBe(12);
    expect(data.recent['chrono:3']).toEqual([]);
  });
});

describe('manual make-up groups', () => {
  it('does nothing unless manual make-up is enabled', () => {
    const data = createDefaultData();
    const result = addManualGroup(data, '2026-01-05', '2026-01-10');
    expect(result.added).toBe(false);
    expect(result.data).toBe(data);
  });

  it('adds one group to an earlier date without touching bests or recent entries', () => {
    const base = createDefaultData({ manualMakeupEnabled: true });
    const beforeBest = JSON.stringify(base.best);
    const beforeRecent = JSON.stringify(base.recent);
    const first = addManualGroup(base, '2026-01-05', '2026-01-10');
    expect(first.added).toBe(true);
    expect(first.data).not.toBe(base);
    expect(base.days).toEqual({});
    expect(first.data.days['2026-01-05']).toEqual({
      groups: 1,
      manualGroups: 1,
      best: {},
    });
    expect(JSON.stringify(first.data.best)).toBe(beforeBest);
    expect(JSON.stringify(first.data.recent)).toBe(beforeRecent);

    const second = addManualGroup(first.data, '2026-01-05', '2026-01-10');
    expect(second.added).toBe(true);
    expect(second.data.days['2026-01-05']).toEqual({
      groups: 2,
      manualGroups: 2,
      best: {},
    });
  });

  it('keeps existing training data for the same day and adds to the group total', () => {
    const base = createDefaultData({ manualMakeupEnabled: true });
    const trained = applySessionResult(
      base,
      chronoResult({ finishedAt: dateMs(2026, 1, 10, 12), totalTimeMs: 12000 }),
    ).data;
    const beforeRecent = JSON.stringify(trained.recent);
    const result = addManualGroup(trained, '2026-01-10', '2026-01-11');
    expect(result.added).toBe(true);
    expect(result.data.days['2026-01-10']).toEqual({
      groups: 2,
      manualGroups: 1,
      best: {
        'chrono:5': {
          mode: 'chrono',
          timeMs: 12000,
          achievedAt: dateMs(2026, 1, 10, 12),
        },
      },
    });
    expect(JSON.stringify(result.data.recent)).toBe(beforeRecent);
  });

  it('rejects today, future dates, invalid dates and disabled make-up', () => {
    const data = createDefaultData({ manualMakeupEnabled: true });
    for (const dateKey of ['2026-01-10', '2026-01-11', '2026-12-31', 'not-a-date']) {
      const result = addManualGroup(data, dateKey, '2026-01-10');
      expect(result.added).toBe(false);
      expect(result.data).toBe(data);
    }
    for (const dateKey of ['2026-02-29', '2026-13-01', '2026-00-10', '2025-2-3', '']) {
      const result = addManualGroup(data, dateKey, '2026-01-10');
      expect(result.added).toBe(false);
      expect(result.data).toBe(data);
    }
    const disabled = createDefaultData();
    expect(addManualGroup(disabled, '2026-01-05', '2026-01-10').added).toBe(false);
  });
});

describe('local date helpers and stats', () => {
  it('formats and validates local date keys strictly', () => {
    expect(toDateKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(toDateKey(dateMs(2024, 2, 29))).toBe('2024-02-29');
    expect(isValidDateKey('2026-01-10')).toBe(true);
    expect(isValidDateKey('2024-02-29')).toBe(true);
    expect(isValidDateKey('2025-02-29')).toBe(false);
    expect(isValidDateKey('2026-02-30')).toBe(false);
    expect(isValidDateKey('2026-13-01')).toBe(false);
    expect(isValidDateKey('2026-00-10')).toBe(false);
    expect(isValidDateKey('2026-1-10')).toBe(false);
    expect(isValidDateKey('2026-01-10 ')).toBe(false);
    expect(isValidDateKey('')).toBe(false);
    expect(isValidDateKey('0000-01-01')).toBe(false);
  });

  it('adds days across months, years and leap days, leaving invalid keys unchanged', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2025-12-31', 1)).toBe('2026-01-01');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(addDays('not-a-date', 1)).toBe('not-a-date');
    expect(addDays('2026-02-30', 1)).toBe('2026-02-30');
  });

  it('computes current and longest streaks with a friendly today check-in', () => {
    const todayActive = makeDays({
      '2026-01-01': 1,
      '2026-01-02': 2,
      '2026-01-03': 1,
    });
    expect(computeStreak(todayActive, '2026-01-03')).toEqual({
      currentStreak: 3,
      longestStreak: 3,
    });
    expect(computeStreak(todayActive, '2026-01-04')).toEqual({
      currentStreak: 3,
      longestStreak: 3,
    });
    expect(computeStreak(todayActive, '2026-01-05')).toEqual({
      currentStreak: 0,
      longestStreak: 3,
    });
    expect(computeStreak({}, '2026-01-05')).toEqual({ currentStreak: 0, longestStreak: 0 });
  });

  it('counts the longest historical run across gaps and ignores zero-group days', () => {
    const days = makeDays({
      '2026-01-01': 1,
      '2026-01-02': 1,
      '2026-01-03': 1,
      '2026-01-04': 0,
      '2026-01-05': 1,
      '2026-01-06': 1,
      '2026-01-07': 1,
      '2026-01-08': 1,
    });
    expect(computeStreak(days, '2026-01-10')).toEqual({ currentStreak: 0, longestStreak: 4 });
    expect(computeStats(days, '2026-01-08')).toEqual({
      currentStreak: 4,
      longestStreak: 4,
      maxGroupsInDay: 1,
      totalDays: 7,
      totalGroups: 7,
    });
  });

  it('computes totals, max groups in a day and active days', () => {
    const days = makeDays({
      '2026-01-01': 2,
      '2026-01-02': 5,
      '2026-01-03': 1,
    });
    expect(computeStats(days, '2026-01-03')).toEqual({
      currentStreak: 3,
      longestStreak: 3,
      maxGroupsInDay: 5,
      totalDays: 3,
      totalGroups: 8,
    });
    expect(computeStats({}, '2026-01-03')).toEqual({
      currentStreak: 0,
      longestStreak: 0,
      maxGroupsInDay: 0,
      totalDays: 0,
      totalGroups: 0,
    });
  });

  it('counts manual make-up groups toward streaks and totals', () => {
    let data = createDefaultData({ manualMakeupEnabled: true });
    data = addManualGroup(data, '2026-01-08', '2026-01-10').data;
    data = addManualGroup(data, '2026-01-09', '2026-01-10').data;
    expect(computeStats(data.days, '2026-01-10')).toEqual({
      currentStreak: 2,
      longestStreak: 2,
      maxGroupsInDay: 1,
      totalDays: 2,
      totalGroups: 2,
    });
  });
});

describe('load, save, backup, clear and export', () => {
  it('returns defaults when there is no stored data', () => {
    const storage = new MemoryStorage();
    const outcome = loadData(storage);
    expect(outcome.recovered).toBe(false);
    expect(outcome.error).toBeNull();
    expect(outcome.backupKey).toBeNull();
    expect(outcome.data).toEqual(createDefaultData());
  });

  it('saves and reloads valid data', () => {
    const storage = new MemoryStorage();
    const data = createDefaultData({
      mode: 'timed',
      difficulty: 7,
      timedDuration: 90,
      prepSeconds: 5,
      dailyGoal: 5,
      manualMakeupEnabled: true,
    });
    data.days['2026-01-10'] = {
      groups: 3,
      manualGroups: 1,
      best: {
        'timed:7:90': {
          mode: 'timed',
          rounds: 4,
          accuracy: 0.9,
          averageRoundTimeMs: 8000,
          achievedAt: 123456,
        },
      },
    };
    data.best['timed:7:90'] = {
      mode: 'timed',
      rounds: 4,
      accuracy: 0.9,
      averageRoundTimeMs: 8000,
      achievedAt: 123456,
    };
    data.recent['timed:7:90'] = [
      {
        at: 123456,
        mode: 'timed',
        difficulty: 7,
        timedDuration: 90,
        totalTimeMs: 90000,
        rounds: 4,
        correctClicks: 194,
        errors: 6,
        accuracy: 0.97,
        averageRoundTimeMs: 8000,
      },
    ];
    expect(saveData(storage, data)).toBe(true);
    expect(storage.getItem(DATA_KEY)).not.toBeNull();
    const outcome = loadData(storage);
    expect(outcome.recovered).toBe(false);
    expect(outcome.error).toBeNull();
    expect(outcome.data).toEqual(data);
  });

  it('reports a save failure when localStorage throws', () => {
    const storage = new MemoryStorage();
    storage.throwOnSet = true;
    expect(saveData(storage, createDefaultData())).toBe(false);
    storage.throwOnSet = false;
    expect(saveData(storage, createDefaultData())).toBe(true);
  });

  it('quarantines corrupt JSON, backs it up and returns defaults', () => {
    const storage = new MemoryStorage();
    storage.seed(DATA_KEY, '{bad json');
    const outcome = loadData(storage, 555);
    expect(outcome.recovered).toBe(true);
    expect(outcome.backupKey).toBe('schulte.v1.backup.555');
    expect(storage.getItem('schulte.v1.backup.555')).toBe('{bad json');
    expect(outcome.data).toEqual(createDefaultData());
    expect(outcome.error).toContain('JSON 解析失败');
  });

  it('does not overwrite existing backups with the same timestamp', () => {
    const storage = new MemoryStorage();
    storage.seed(DATA_KEY, '{first bad');
    const first = loadData(storage, 777);
    storage.seed(DATA_KEY, '{second bad');
    const second = loadData(storage, 777);
    expect(first.backupKey).toBe('schulte.v1.backup.777');
    expect(second.backupKey).toBe('schulte.v1.backup.777-1');
    expect(storage.getItem('schulte.v1.backup.777')).toBe('{first bad');
    expect(storage.getItem('schulte.v1.backup.777-1')).toBe('{second bad');
  });

  it('quarantines unsupported or missing schema versions and reports the reason', () => {
    const oldStorage = new MemoryStorage();
    oldStorage.seed(DATA_KEY, JSON.stringify({ schemaVersion: 0, settings: {} }));
    const old = loadData(oldStorage, 12);
    expect(old.recovered).toBe(true);
    expect(old.error).toContain('不支持的 schema 版本：0');
    expect(old.backupKey).toBe('schulte.v1.backup.12');
    expect(oldStorage.getItem('schulte.v1.backup.12')).toBe(
      JSON.stringify({ schemaVersion: 0, settings: {} }),
    );

    const unknownStorage = new MemoryStorage();
    unknownStorage.seed(DATA_KEY, JSON.stringify({ schemaVersion: 99 }));
    expect(loadData(unknownStorage, 13).error).toContain('不支持的 schema 版本：99');

    const missingStorage = new MemoryStorage();
    missingStorage.seed(DATA_KEY, JSON.stringify({ settings: DEFAULT_SETTINGS }));
    expect(loadData(missingStorage, 14).error).toContain('缺少有效的 schemaVersion');
  });

  it('quarantines malformed data with a valid schema marker', () => {
    const rawStorage = new MemoryStorage();
    rawStorage.seed(DATA_KEY, JSON.stringify({ schemaVersion: 1 }));
    const raw = loadData(rawStorage, 20);
    expect(raw.recovered).toBe(true);
    expect(raw.error).toContain('数据结构校验失败');
    expect(raw.backupKey).toBe('schulte.v1.backup.20');
  });

  it('rejects invalid settings, days, bests and recent data', () => {
    const base = createDefaultData();
    const cases: Array<{ name: string; data: StoredData }> = [
      {
        name: 'invalid daily goal',
        data: corrupt(base, (copy) => {
          copy.settings.dailyGoal = 2 as never;
        }),
      },
      {
        name: 'invalid day key',
        data: corrupt(base, (copy) => {
          copy.days['2026-02-30'] = { groups: 1, manualGroups: 0, best: {} };
        }),
      },
      {
        name: 'manual groups above total groups',
        data: corrupt(base, (copy) => {
          copy.days['2026-01-10'] = { groups: 1, manualGroups: 2, best: {} };
        }),
      },
      {
        name: 'invalid best record',
        data: corrupt(base, (copy) => {
          copy.best['chrono:5'] = { mode: 'chrono', timeMs: -1, achievedAt: 1 };
        }),
      },
      {
        name: 'invalid best bucket',
        data: corrupt(base, (copy) => {
          (copy.best as Record<string, unknown>)['chrono:4'] = {
            mode: 'chrono',
            timeMs: 1,
            achievedAt: 1,
          };
        }),
      },
      {
        name: 'missing recent bucket',
        data: corrupt(base, (copy) => {
          (copy.recent as unknown as Record<string, unknown>)['chrono:5'] = undefined;
        }),
      },
      {
        name: 'invalid recent list',
        data: corrupt(base, (copy) => {
          (copy.recent as Record<string, unknown>)['chrono:5'] = 'not-a-list';
        }),
      },
      {
        name: 'too many recent entries',
        data: corrupt(base, (copy) => {
          const record = {
            at: 1,
            mode: 'chrono' as const,
            difficulty: 5 as const,
            timedDuration: null,
            totalTimeMs: 1,
            rounds: 1,
            correctClicks: 25,
            errors: 0,
            accuracy: 1,
            averageRoundTimeMs: 1,
          };
          copy.recent['chrono:5'] = Array.from({ length: 11 }, () => ({ ...record }));
        }),
      },
      {
        name: 'invalid recent item',
        data: corrupt(base, (copy) => {
          copy.recent['chrono:5'] = [{ bad: true } as never];
        }),
      },
    ];
    for (const testCase of cases) {
      const storage = new MemoryStorage();
      storage.seed(DATA_KEY, JSON.stringify(testCase.data));
      const outcome = loadData(storage, 30);
      expect(outcome.recovered, testCase.name).toBe(true);
      expect(outcome.error, testCase.name).toContain('数据结构校验失败');
      expect(outcome.data, testCase.name).toEqual(createDefaultData());
    }
  });

  it('quarantines malformed recent coordinates and timed best fields', () => {
    const base = createDefaultData();
    const badRecent = corrupt(base, (copy) => {
      copy.recent['timed:5:30'] = [
        {
          at: 1,
          mode: 'timed',
          difficulty: 5,
          timedDuration: 15,
          totalTimeMs: 30000,
          rounds: 1,
          correctClicks: 1,
          errors: 0,
          accuracy: 1,
          averageRoundTimeMs: 1,
        },
      ];
    });
    const storage = new MemoryStorage();
    storage.seed(DATA_KEY, JSON.stringify(badRecent));
    expect(loadData(storage).recovered).toBe(true);
    const unknownKey = corrupt(base, (copy) => {
      (copy.recent as Record<string, unknown>)['chrono:4'] = [];
    });
    storage.seed(DATA_KEY, JSON.stringify(unknownKey));
    expect(loadData(storage).recovered).toBe(true);
    const badBest = corrupt(base, (copy) => {
      copy.best['timed:5:30'] = {
        mode: 'timed',
        rounds: 1,
        accuracy: 1.2,
        averageRoundTimeMs: 1,
        achievedAt: 1,
      };
    });
    storage.seed(DATA_KEY, JSON.stringify(badBest));
    expect(loadData(storage).recovered).toBe(true);
  });

  it('reports read failures and backup failures without throwing', () => {
    const unreadable = new MemoryStorage();
    unreadable.throwOnGet = true;
    const readFailure = loadData(unreadable, 1);
    expect(readFailure.recovered).toBe(false);
    expect(readFailure.backupKey).toBeNull();
    expect(readFailure.error).toContain('读取本地数据失败');
    expect(readFailure.error).toContain('blocked');
    expect(readFailure.data).toEqual(createDefaultData());

    const unwritable = new MemoryStorage();
    unwritable.seed(DATA_KEY, '{bad');
    unwritable.throwOnSet = true;
    const backupFailure = loadData(unwritable, 1);
    expect(backupFailure.recovered).toBe(true);
    expect(backupFailure.backupKey).toBeNull();
    expect(backupFailure.error).toContain('JSON 解析失败');
    expect(backupFailure.error).toContain('备份失败：quota');
    expect(backupFailure.data).toEqual(createDefaultData());
  });

  it('clears only its own storage prefix and reports failures', () => {
    const storage = new MemoryStorage();
    storage.seed('other-app', 'keep');
    storage.seed(DATA_KEY, '{}');
    storage.seed('schulte.v1.backup.1', 'backup');
    storage.seed('schulte.v2.data', 'future');
    expect(clearData(storage)).toBe(true);
    expect(storage.keys().sort()).toEqual(['other-app', 'schulte.v2.data']);

    const failing = new MemoryStorage();
    failing.seed(DATA_KEY, 'x');
    failing.throwOnRemove = true;
    expect(clearData(failing)).toBe(false);
    expect(failing.getItem(DATA_KEY)).toBe('x');
    failing.throwOnRemove = false;
    expect(clearData(failing)).toBe(true);

    const unreadable = new MemoryStorage();
    Object.defineProperty(unreadable, 'length', {
      get() {
        throw new Error('blocked length');
      },
    });
    expect(clearData(unreadable)).toBe(false);
  });

  it('can clear history while preserving explicitly protected preferences', () => {
    const storage = new MemoryStorage();
    storage.seed(DATA_KEY, '{"history":true}');
    storage.seed(PREFERENCES_KEY, '{"dimClicked":true}');
    storage.seed('schulte.v1.backup.1', 'backup');
    storage.seed('other-app', 'keep');
    expect(clearData(storage, [PREFERENCES_KEY])).toBe(true);
    expect(storage.getItem(PREFERENCES_KEY)).toBe('{"dimClicked":true}');
    expect(storage.getItem(DATA_KEY)).toBeNull();
    expect(storage.getItem('schulte.v1.backup.1')).toBeNull();
    expect(storage.getItem('other-app')).toBe('keep');
  });

  it('exports the complete data with timestamp, app version and schema version', () => {
    const data = createDefaultData({ difficulty: 3 });
    data.days['2026-01-10'] = { groups: 1, manualGroups: 0, best: {} };
    const now = new Date('2026-01-02T03:04:05.000Z');
    const raw = exportData(data, now);
    expect(raw).toContain('\n  "format"');
    const parsed = JSON.parse(raw) as {
      format: string;
      exportedAt: string;
      appVersion: string;
      schemaVersion: number;
      data: StoredData;
    };
    expect(parsed).toEqual({
      format: 'schulte.v1.export',
      exportedAt: '2026-01-02T03:04:05.000Z',
      appVersion: '0.2.7',
      schemaVersion: 1,
      data,
    });
  });
});
