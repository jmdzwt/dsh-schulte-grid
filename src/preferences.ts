import {
  BOARD_PATTERNS,
  CIRCLE_ROTATION_MODES,
  INTERFERENCE_LEVELS,
  ROTATION_SPEEDS,
} from './board';
import type { BoardPattern, CircleRotationMode, InterferenceLevel, RotationSpeed } from './board';
import { STORAGE_PREFIX } from './storage';
import type { StorageLike } from './storage';

export interface Preferences {
  pattern: BoardPattern;
  colorInterference: boolean;
  rotationSpeed: RotationSpeed;
  rotationMode: CircleRotationMode;
  reduceMotion: boolean;
  showNextHint: boolean;
  dimClicked: boolean;
}

export const PREFERENCES_KEY = `${STORAGE_PREFIX}preferences`;

export const DEFAULT_PREFERENCES: Preferences = {
  pattern: 'grid',
  colorInterference: false,
  rotationSpeed: 'off',
  rotationMode: 'same',
  reduceMotion: false,
  showNextHint: false,
  dimClicked: false,
};

export type InterferencePreset = Pick<
  Preferences,
  'pattern' | 'colorInterference' | 'rotationSpeed'
>;

/**
 * One-click interference presets. Manual controls remain independent: they
 * change one field at a time, and the preset pill becomes unselected (custom)
 * when the combination no longer matches any preset.
 */
export const INTERFERENCE_PRESETS: Record<InterferenceLevel, InterferencePreset> = {
  none: { pattern: 'grid', colorInterference: false, rotationSpeed: 'off' },
  low: { pattern: 'grid', colorInterference: true, rotationSpeed: 'off' },
  medium: { pattern: 'irregular', colorInterference: true, rotationSpeed: 'off' },
  high: { pattern: 'irregular', colorInterference: true, rotationSpeed: 'medium' },
};

export function applyInterferencePreset(
  current: Preferences,
  level: InterferenceLevel,
): Preferences {
  return { ...current, ...INTERFERENCE_PRESETS[level] };
}

export function matchInterferenceLevel(preferences: Preferences): InterferenceLevel | null {
  for (const level of INTERFERENCE_LEVELS) {
    const preset = INTERFERENCE_PRESETS[level];
    if (
      preferences.pattern === preset.pattern &&
      preferences.colorInterference === preset.colorInterference &&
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
    return {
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
        (CIRCLE_ROTATION_MODES as readonly string[]).includes(parsed.rotationMode)
          ? (parsed.rotationMode as CircleRotationMode)
          : DEFAULT_PREFERENCES.rotationMode,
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
