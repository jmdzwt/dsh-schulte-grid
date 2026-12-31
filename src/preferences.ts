import {
  BOARD_PATTERNS,
  INTERFERENCE_LEVELS,
  ROTATION_MODES,
  ROTATION_SPEEDS,
  SPLIT_MERGE_LEVELS,
} from './board';
import type {
  BoardPattern,
  InterferenceLevel,
  RotationMode,
  RotationSpeed,
  SplitMergeLevel,
} from './board';
import { STORAGE_PREFIX } from './storage';
import type { StorageLike } from './storage';

export interface Preferences {
  pattern: BoardPattern;
  colorInterference: boolean;
  rotationSpeed: RotationSpeed;
  rotationMode: RotationMode;
  splitMergeLevel: SplitMergeLevel;
  reduceMotion: boolean;
  showNextHint: boolean;
  dimClicked: boolean;
}

export const PREFERENCES_KEY = `${STORAGE_PREFIX}preferences`;

export const DEFAULT_PREFERENCES: Preferences = {
  pattern: 'grid',
  colorInterference: false,
  rotationSpeed: 'off',
  rotationMode: 'off',
  splitMergeLevel: 'off',
  reduceMotion: false,
  showNextHint: false,
  dimClicked: false,
};

export type InterferencePreset = Pick<
  Preferences,
  'colorInterference' | 'rotationSpeed' | 'rotationMode' | 'splitMergeLevel'
>;

/**
 * One-click interference presets for the current board shape. A preset never
 * changes the board pattern, and never enables controls that the pattern does
 * not support. Manual controls remain independent: the level becomes custom
 * as soon as the applicable fields no longer match a preset.
 */
export const INTERFERENCE_PRESETS: Record<
  BoardPattern,
  Record<InterferenceLevel, InterferencePreset>
> = {
  grid: {
    none: {
      colorInterference: false,
      rotationSpeed: 'off',
      rotationMode: 'off',
      splitMergeLevel: 'off',
    },
    low: {
      colorInterference: true,
      rotationSpeed: 'off',
      rotationMode: 'off',
      splitMergeLevel: 'off',
    },
    medium: {
      colorInterference: true,
      rotationSpeed: 'off',
      rotationMode: 'off',
      splitMergeLevel: 'medium',
    },
    high: {
      colorInterference: true,
      rotationSpeed: 'off',
      rotationMode: 'off',
      splitMergeLevel: 'high',
    },
  },
  irregular: {
    none: {
      colorInterference: false,
      rotationSpeed: 'off',
      rotationMode: 'off',
      splitMergeLevel: 'off',
    },
    low: {
      colorInterference: true,
      rotationSpeed: 'off',
      rotationMode: 'off',
      splitMergeLevel: 'off',
    },
    medium: {
      colorInterference: true,
      rotationSpeed: 'slow',
      rotationMode: 'whole',
      splitMergeLevel: 'off',
    },
    high: {
      colorInterference: true,
      rotationSpeed: 'fast',
      rotationMode: 'whole',
      splitMergeLevel: 'off',
    },
  },
  circle: {
    none: {
      colorInterference: false,
      rotationSpeed: 'off',
      rotationMode: 'off',
      splitMergeLevel: 'off',
    },
    low: {
      colorInterference: true,
      rotationSpeed: 'off',
      rotationMode: 'off',
      splitMergeLevel: 'off',
    },
    medium: {
      colorInterference: true,
      rotationSpeed: 'slow',
      rotationMode: 'same',
      splitMergeLevel: 'off',
    },
    high: {
      colorInterference: true,
      rotationSpeed: 'fast',
      rotationMode: 'reverse',
      splitMergeLevel: 'off',
    },
  },
};

/**
 * Drop values that do not make sense for the given board shape. This is also
 * used on load so old stored preferences cannot leave hidden/invalid state.
 */
export function normalizePreferencesForPattern(
  preferences: Preferences,
  pattern: BoardPattern = preferences.pattern,
): Preferences {
  const next: Preferences = { ...preferences, pattern };
  const hasRotation = preferences.rotationMode !== 'off' && preferences.rotationSpeed !== 'off';

  if (pattern === 'grid') {
    next.rotationMode = 'off';
    next.rotationSpeed = 'off';
    if (preferences.pattern !== 'grid') next.splitMergeLevel = 'off';
    return next;
  }

  next.splitMergeLevel = 'off';
  if (!hasRotation) {
    next.rotationMode = 'off';
    next.rotationSpeed = 'off';
    return next;
  }

  if (pattern === 'irregular') {
    next.rotationMode = 'whole';
  } else {
    next.rotationMode = preferences.rotationMode === 'reverse' ? 'reverse' : 'same';
  }
  return next;
}

export function applyInterferencePreset(
  current: Preferences,
  level: InterferenceLevel,
): Preferences {
  const normalized = normalizePreferencesForPattern(current, current.pattern);
  return { ...normalized, ...INTERFERENCE_PRESETS[normalized.pattern][level] };
}

export function matchInterferenceLevel(preferences: Preferences): InterferenceLevel | null {
  for (const level of INTERFERENCE_LEVELS) {
    const preset = INTERFERENCE_PRESETS[preferences.pattern][level];
    if (preferences.colorInterference !== preset.colorInterference) continue;
    if (preferences.pattern === 'grid') {
      if (preferences.splitMergeLevel === preset.splitMergeLevel) return level;
    } else if (
      preferences.rotationMode === preset.rotationMode &&
      preferences.rotationSpeed === preset.rotationSpeed
    ) {
      return level;
    }
  }
  return null;
}

function isPreferencesRecord(value: unknown): value is Partial<Record<keyof Preferences, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Best-effort preferences load; malformed values fall back field-by-field. */
export function loadPreferences(storage: StorageLike): Preferences {
  try {
    const raw = storage.getItem(PREFERENCES_KEY);
    if (raw === null) return { ...DEFAULT_PREFERENCES };
    const parsed: unknown = JSON.parse(raw);
    if (!isPreferencesRecord(parsed)) return { ...DEFAULT_PREFERENCES };
    const loaded: Preferences = {
      pattern:
        typeof parsed.pattern === 'string' &&
        (BOARD_PATTERNS as readonly string[]).includes(parsed.pattern)
          ? (parsed.pattern as BoardPattern)
          : DEFAULT_PREFERENCES.pattern,
      colorInterference:
        typeof parsed.colorInterference === 'boolean'
          ? parsed.colorInterference
          : DEFAULT_PREFERENCES.colorInterference,
      rotationSpeed:
        typeof parsed.rotationSpeed === 'string' &&
        (ROTATION_SPEEDS as readonly string[]).includes(parsed.rotationSpeed)
          ? (parsed.rotationSpeed as RotationSpeed)
          : DEFAULT_PREFERENCES.rotationSpeed,
      rotationMode:
        typeof parsed.rotationMode === 'string' &&
        (ROTATION_MODES as readonly string[]).includes(parsed.rotationMode)
          ? (parsed.rotationMode as RotationMode)
          : DEFAULT_PREFERENCES.rotationMode,
      splitMergeLevel:
        typeof parsed.splitMergeLevel === 'string' &&
        (SPLIT_MERGE_LEVELS as readonly string[]).includes(parsed.splitMergeLevel)
          ? (parsed.splitMergeLevel as SplitMergeLevel)
          : DEFAULT_PREFERENCES.splitMergeLevel,
      reduceMotion:
        typeof parsed.reduceMotion === 'boolean'
          ? parsed.reduceMotion
          : DEFAULT_PREFERENCES.reduceMotion,
      showNextHint:
        typeof parsed.showNextHint === 'boolean'
          ? parsed.showNextHint
          : DEFAULT_PREFERENCES.showNextHint,
      dimClicked:
        typeof parsed.dimClicked === 'boolean' ? parsed.dimClicked : DEFAULT_PREFERENCES.dimClicked,
    };
    return normalizePreferencesForPattern(loaded, loaded.pattern);
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(storage: StorageLike, preferences: Preferences): boolean {
  try {
    storage.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
    return true;
  } catch {
    return false;
  }
}
