/**
 * Versioned local persistence, pure statistics helpers, and export for the
 * Schulte-grid plugin. All writes stay in the page's localStorage under the
 * "schulte.v1." prefix; nothing is uploaded.
 */

import { DAILY_GOALS, DIFFICULTIES, PREP_OPTIONS, TIMED_DURATIONS } from './engine';
import type {
  DailyGoal,
  Difficulty,
  EngineConfig,
  Mode,
  PrepSeconds,
  SessionResult,
  TimedDuration,
} from './engine';

export const SCHEMA_VERSION = 1 as const;
export const APP_VERSION = '0.2.8';
export const STORAGE_PREFIX = 'schulte.v1.';
export const DATA_KEY = `${STORAGE_PREFIX}data`;
export const BACKUP_PREFIX = `${STORAGE_PREFIX}backup.`;

export interface Settings extends EngineConfig {
  dailyGoal: DailyGoal;
  manualMakeupEnabled: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  mode: 'chrono',
  difficulty: 5,
  timedDuration: 30,
  prepSeconds: 3,
  dailyGoal: 3,
  manualMakeupEnabled: false,
};

export type ChronoBucketKey = `chrono:${Difficulty}`;
export type TimedBucketKey = `timed:${Difficulty}:${TimedDuration}`;
export type BucketKey = ChronoBucketKey | TimedBucketKey;

export function chronoKey(difficulty: Difficulty): ChronoBucketKey {
  return `chrono:${difficulty}`;
}

export function timedKey(difficulty: Difficulty, duration: TimedDuration): TimedBucketKey {
  return `timed:${difficulty}:${duration}`;
}

export const ALL_BUCKET_KEYS: readonly BucketKey[] = [
  ...DIFFICULTIES.map((difficulty) => chronoKey(difficulty)),
  ...DIFFICULTIES.flatMap((difficulty) =>
    TIMED_DURATIONS.map((duration) => timedKey(difficulty, duration)),
  ),
];

export interface ChronoBest {
  mode: 'chrono';
  timeMs: number;
  achievedAt: number;
}

export interface TimedBest {
  mode: 'timed';
  rounds: number;
  accuracy: number | null;
  averageRoundTimeMs: number | null;
  achievedAt: number;
}

export type BestRecord = ChronoBest | TimedBest;

export interface RecentRecord {
  at: number;
  mode: Mode;
  difficulty: Difficulty;
  timedDuration: TimedDuration | null;
  totalTimeMs: number;
  rounds: number;
  correctClicks: number;
  errors: number;
  accuracy: number | null;
  averageRoundTimeMs: number | null;
}

export interface DayStats {
  /** Total groups that day, including manual make-up groups. */
  groups: number;
  manualGroups: number;
  best: Partial<Record<BucketKey, BestRecord>>;
}

export interface StoredData {
  schemaVersion: 1;
  settings: Settings;
  days: Record<string, DayStats>;
  best: Partial<Record<BucketKey, BestRecord>>;
  recent: Record<BucketKey, RecentRecord[]>;
}

function emptyRecent(): Record<BucketKey, RecentRecord[]> {
  const recent = {} as Record<BucketKey, RecentRecord[]>;
  for (const key of ALL_BUCKET_KEYS) recent[key] = [];
  return recent;
}

export function createDefaultData(overrides: Partial<Settings> = {}): StoredData {
  return {
    schemaVersion: SCHEMA_VERSION,
    settings: { ...DEFAULT_SETTINGS, ...overrides },
    days: {},
    best: {},
    recent: emptyRecent(),
  };
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
}

export interface LoadOutcome {
  data: StoredData;
  recovered: boolean;
  backupKey: string | null;
  error: string | null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function bucketKeyForResult(
  result: Pick<SessionResult, 'mode' | 'difficulty' | 'timedDuration'>,
): BucketKey {
  if (result.mode === 'chrono') return chronoKey(result.difficulty);
  return timedKey(result.difficulty, result.timedDuration ?? DEFAULT_SETTINGS.timedDuration);
}

export function isBetterRecord(candidate: BestRecord, current: BestRecord | undefined): boolean {
  if (!current) return true;
  if (candidate.mode === 'chrono' && current.mode === 'chrono') {
    return candidate.timeMs < current.timeMs;
  }
  if (candidate.mode === 'timed' && current.mode === 'timed') {
    if (candidate.rounds !== current.rounds) return candidate.rounds > current.rounds;
    const candidateAccuracy = candidate.accuracy ?? -1;
    const currentAccuracy = current.accuracy ?? -1;
    if (candidateAccuracy !== currentAccuracy) return candidateAccuracy > currentAccuracy;
    const candidateAverage = candidate.averageRoundTimeMs ?? Number.POSITIVE_INFINITY;
    const currentAverage = current.averageRoundTimeMs ?? Number.POSITIVE_INFINITY;
    if (candidateAverage !== currentAverage) return candidateAverage < currentAverage;
    return false;
  }
  return false;
}

function toBestRecord(result: SessionResult): BestRecord {
  if (result.mode === 'chrono') {
    return { mode: 'chrono', timeMs: result.totalTimeMs, achievedAt: result.finishedAt };
  }
  return {
    mode: 'timed',
    rounds: result.rounds,
    accuracy: result.accuracy,
    averageRoundTimeMs: result.averageRoundTimeMs,
    achievedAt: result.finishedAt,
  };
}

export interface ApplySessionSummary {
  data: StoredData;
  key: BucketKey;
  isNewBest: boolean;
  isNewDayBest: boolean;
  record: RecentRecord;
}

/**
 * Record one finished session: always a daily group, always a recent entry,
 * and conditionally a new bucket/day best. Never mutates the input data.
 */
export function applySessionResult(data: StoredData, result: SessionResult): ApplySessionSummary {
  const key = bucketKeyForResult(result);
  const record: RecentRecord = {
    at: result.finishedAt,
    mode: result.mode,
    difficulty: result.difficulty,
    timedDuration: result.mode === 'timed' ? result.timedDuration : null,
    totalTimeMs: result.totalTimeMs,
    rounds: result.rounds,
    correctClicks: result.correctClicks,
    errors: result.errors,
    accuracy: result.accuracy,
    averageRoundTimeMs: result.averageRoundTimeMs,
  };
  const candidate = toBestRecord(result);
  const previousBest = data.best[key];
  const isNewBest = !previousBest || isBetterRecord(candidate, previousBest);

  const dayKey = toDateKey(result.finishedAt);
  const existingDay = data.days[dayKey] ?? { groups: 0, manualGroups: 0, best: {} };
  const previousDayBest = existingDay.best[key];
  const isNewDayBest = !previousDayBest || isBetterRecord(candidate, previousDayBest);

  const bucketRecent = data.recent[key] ?? [];
  const nextDay: DayStats = {
    groups: existingDay.groups + 1,
    manualGroups: existingDay.manualGroups,
    best: isNewDayBest ? { ...existingDay.best, [key]: candidate } : { ...existingDay.best },
  };
  const nextData: StoredData = {
    ...data,
    days: { ...data.days, [dayKey]: nextDay },
    best: isNewBest ? { ...data.best, [key]: candidate } : { ...data.best },
    recent: {
      ...data.recent,
      [key]: [record, ...bucketRecent].slice(0, 10),
    },
  };
  return { data: nextData, key, isNewBest, isNewDayBest, record };
}

export interface ManualGroupSummary {
  data: StoredData;
  added: boolean;
}

/**
 * Add one manual make-up group to a past day. Manual groups count toward
 * check-ins and totals, never toward best records or recent sessions.
 */
export function addManualGroup(
  data: StoredData,
  dateKey: string,
  todayKey: string,
): ManualGroupSummary {
  if (!data.settings.manualMakeupEnabled) return { data, added: false };
  if (!isValidDateKey(dateKey) || !isValidDateKey(todayKey)) return { data, added: false };
  if (dateKey >= todayKey) return { data, added: false };

  const existingDay = data.days[dateKey] ?? { groups: 0, manualGroups: 0, best: {} };
  const nextDay: DayStats = {
    groups: existingDay.groups + 1,
    manualGroups: existingDay.manualGroups + 1,
    best: { ...existingDay.best },
  };
  return {
    data: { ...data, days: { ...data.days, [dateKey]: nextDay } },
    added: true,
  };
}

const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function splitDateKey(key: string): { year: number; month: number; day: number } | null {
  const match = DATE_KEY_PATTERN.exec(key);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  return { year, month, day };
}

export function isValidDateKey(key: string): boolean {
  return splitDateKey(key) !== null;
}

export function toDateKey(value: number | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDays(dateKey: string, days: number): string {
  const parts = splitDateKey(dateKey);
  if (!parts) return dateKey;
  const date = new Date(parts.year, parts.month - 1, parts.day + days);
  return toDateKey(date);
}

function activeGroupKeys(days: Record<string, DayStats>): string[] {
  return Object.keys(days)
    .filter((key) => isValidDateKey(key) && (days[key]?.groups ?? 0) > 0)
    .sort();
}

export interface StreakStats {
  currentStreak: number;
  longestStreak: number;
}

export function computeStreak(days: Record<string, DayStats>, todayKey: string): StreakStats {
  const active = new Set(activeGroupKeys(days));

  let currentStreak = 0;
  let cursor = active.has(todayKey) ? todayKey : addDays(todayKey, -1);
  while (active.has(cursor)) {
    currentStreak += 1;
    cursor = addDays(cursor, -1);
  }

  let longestStreak = 0;
  let run = 0;
  let previous: string | null = null;
  for (const key of [...active].sort()) {
    if (previous !== null && addDays(previous, 1) === key) run += 1;
    else run = 1;
    if (run > longestStreak) longestStreak = run;
    previous = key;
  }
  return { currentStreak, longestStreak };
}

export interface TrainingStats extends StreakStats {
  maxGroupsInDay: number;
  totalDays: number;
  totalGroups: number;
}

export function computeStats(days: Record<string, DayStats>, todayKey: string): TrainingStats {
  const { currentStreak, longestStreak } = computeStreak(days, todayKey);
  const keys = activeGroupKeys(days);
  let maxGroupsInDay = 0;
  let totalGroups = 0;
  for (const key of keys) {
    const groups = days[key]?.groups ?? 0;
    if (groups > maxGroupsInDay) maxGroupsInDay = groups;
    totalGroups += groups;
  }
  return {
    currentStreak,
    longestStreak,
    maxGroupsInDay,
    totalDays: keys.length,
    totalGroups,
  };
}

/** JSON export: timestamp, app version, schema version, and the complete data. */
export function exportData(data: StoredData, now: Date = new Date()): string {
  return JSON.stringify(
    {
      format: 'schulte.v1.export',
      exportedAt: now.toISOString(),
      appVersion: APP_VERSION,
      schemaVersion: SCHEMA_VERSION,
      data,
    },
    null,
    2,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonNegativeNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0;
}

function isNonNegativeInt(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value) && value >= 0;
}

function isUnitNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0 && value <= 1;
}

function isMode(value: unknown): value is Mode {
  return value === 'chrono' || value === 'timed';
}

function isDifficulty(value: unknown): value is Difficulty {
  return typeof value === 'number' && (DIFFICULTIES as readonly number[]).includes(value);
}

function isTimedDuration(value: unknown): value is TimedDuration {
  return typeof value === 'number' && (TIMED_DURATIONS as readonly number[]).includes(value);
}

function isPrepSeconds(value: unknown): value is PrepSeconds {
  return typeof value === 'number' && (PREP_OPTIONS as readonly number[]).includes(value);
}

function isDailyGoal(value: unknown): value is DailyGoal {
  return typeof value === 'number' && (DAILY_GOALS as readonly number[]).includes(value);
}

function isValidSettings(value: unknown): value is Settings {
  if (!isRecord(value)) return false;
  return (
    isMode(value.mode) &&
    isDifficulty(value.difficulty) &&
    isTimedDuration(value.timedDuration) &&
    isPrepSeconds(value.prepSeconds) &&
    isDailyGoal(value.dailyGoal) &&
    typeof value.manualMakeupEnabled === 'boolean'
  );
}

interface BucketInfo {
  mode: Mode;
  difficulty: Difficulty;
  duration: TimedDuration | null;
}

function parseBucketKey(key: string): BucketInfo | null {
  const parts = key.split(':');
  if (parts.length === 2 && parts[0] === 'chrono') {
    const difficulty = Number(parts[1]);
    if (isDifficulty(difficulty)) return { mode: 'chrono', difficulty, duration: null };
    return null;
  }
  if (parts.length === 3 && parts[0] === 'timed') {
    const difficulty = Number(parts[1]);
    const duration = Number(parts[2]);
    if (isDifficulty(difficulty) && isTimedDuration(duration)) {
      return { mode: 'timed', difficulty, duration };
    }
  }
  return null;
}

function isValidBestForKey(key: string, value: unknown): value is BestRecord {
  const info = parseBucketKey(key);
  if (!info || !isRecord(value)) return false;
  if (!isNonNegativeNumber(value.achievedAt)) return false;
  if (info.mode === 'chrono') {
    return value.mode === 'chrono' && isNonNegativeNumber(value.timeMs);
  }
  return (
    value.mode === 'timed' &&
    isNonNegativeInt(value.rounds) &&
    (value.accuracy === null || isUnitNumber(value.accuracy)) &&
    (value.averageRoundTimeMs === null || isNonNegativeNumber(value.averageRoundTimeMs))
  );
}

function isValidRecentForKey(key: string, value: unknown): value is RecentRecord {
  const info = parseBucketKey(key);
  if (!info || !isRecord(value)) return false;
  if (value.mode !== info.mode || value.difficulty !== info.difficulty) return false;
  if (info.mode === 'chrono') {
    if (value.timedDuration !== null) return false;
  } else if (value.timedDuration !== info.duration) {
    return false;
  }
  return (
    isNonNegativeNumber(value.at) &&
    isNonNegativeNumber(value.totalTimeMs) &&
    isNonNegativeInt(value.rounds) &&
    isNonNegativeInt(value.correctClicks) &&
    isNonNegativeInt(value.errors) &&
    (value.accuracy === null || isUnitNumber(value.accuracy)) &&
    (value.averageRoundTimeMs === null || isNonNegativeNumber(value.averageRoundTimeMs))
  );
}

function isValidBestMap(value: unknown): value is Partial<Record<BucketKey, BestRecord>> {
  if (!isRecord(value)) return false;
  for (const [key, record] of Object.entries(value)) {
    if (!isValidBestForKey(key, record)) return false;
  }
  return true;
}

function isValidDayStats(value: unknown): value is DayStats {
  if (!isRecord(value)) return false;
  if (!isNonNegativeInt(value.groups)) return false;
  if (!isNonNegativeInt(value.manualGroups) || value.manualGroups > value.groups) return false;
  return isValidBestMap(value.best);
}

function isValidStoredData(value: unknown): value is StoredData {
  if (!isRecord(value)) return false;
  if (value.schemaVersion !== SCHEMA_VERSION) return false;
  if (!isValidSettings(value.settings)) return false;
  if (!isRecord(value.days)) return false;
  for (const [key, day] of Object.entries(value.days)) {
    if (!isValidDateKey(key) || !isValidDayStats(day)) return false;
  }
  if (!isValidBestMap(value.best)) return false;
  if (!isRecord(value.recent)) return false;
  const recentKeys = Object.keys(value.recent);
  if (
    recentKeys.length !== ALL_BUCKET_KEYS.length ||
    recentKeys.some((key) => !(ALL_BUCKET_KEYS as readonly string[]).includes(key))
  ) {
    return false;
  }
  for (const key of ALL_BUCKET_KEYS) {
    const list = value.recent[key];
    if (!Array.isArray(list) || list.length > 10) return false;
    for (const item of list) {
      if (!isValidRecentForKey(key, item)) return false;
    }
  }
  return true;
}

function writeBackup(storage: StorageLike, raw: string, now: number): string {
  const base = `${BACKUP_PREFIX}${now}`;
  for (let index = 0; index < 100; index += 1) {
    const key = index === 0 ? base : `${base}-${index}`;
    let existing: string | null;
    try {
      existing = storage.getItem(key);
    } catch {
      existing = null;
    }
    if (existing === null) {
      storage.setItem(key, raw);
      return key;
    }
  }
  throw new Error('无法生成备份键');
}

export function loadData(storage: StorageLike, now: number = Date.now()): LoadOutcome {
  let raw: string | null;
  try {
    raw = storage.getItem(DATA_KEY);
  } catch (error) {
    return {
      data: createDefaultData(),
      recovered: false,
      backupKey: null,
      error: `读取本地数据失败：${errorMessage(error)}`,
    };
  }
  if (raw === null) {
    return { data: createDefaultData(), recovered: false, backupKey: null, error: null };
  }

  let parsed: unknown;
  let failure: string | null = null;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch (error) {
    failure = `JSON 解析失败：${errorMessage(error)}`;
  }
  if (failure === null) {
    if (!isRecord(parsed) || typeof parsed.schemaVersion !== 'number') {
      failure = '缺少有效的 schemaVersion';
    } else if (parsed.schemaVersion !== SCHEMA_VERSION) {
      failure = `不支持的 schema 版本：${parsed.schemaVersion}`;
    } else if (!isValidStoredData(parsed)) {
      failure = '数据结构校验失败';
    }
  }
  if (failure === null) {
    return { data: parsed as StoredData, recovered: false, backupKey: null, error: null };
  }

  let backupKey: string | null = null;
  let backupError: string | null = null;
  try {
    backupKey = writeBackup(storage, raw, now);
  } catch (error) {
    backupError = errorMessage(error);
  }
  return {
    data: createDefaultData(),
    recovered: true,
    backupKey,
    error: backupError === null ? failure : `${failure}；备份失败：${backupError}`,
  };
}

export function saveData(storage: StorageLike, data: StoredData): boolean {
  try {
    storage.setItem(DATA_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function clearData(storage: StorageLike, preserveKeys: readonly string[] = []): boolean {
  let keys: string[];
  try {
    keys = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key !== null && key.startsWith(STORAGE_PREFIX) && !preserveKeys.includes(key)) {
        keys.push(key);
      }
    }
  } catch {
    return false;
  }
  let success = true;
  for (const key of keys) {
    try {
      storage.removeItem(key);
    } catch {
      success = false;
    }
  }
  return success;
}
