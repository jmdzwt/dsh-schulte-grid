import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFERENCES,
  INTERFERENCE_PRESETS,
  PREFERENCES_KEY,
  applyInterferencePreset,
  loadPreferences,
  matchInterferenceLevel,
  normalizePreferencesForPattern,
  savePreferences,
} from '../src/preferences';
import type { Preferences } from '../src/preferences';
import type { StorageLike } from '../src/storage';

class MemoryStorage implements StorageLike {
  readonly entries = new Map<string, string>();
  failWrites = false;

  constructor(initial: Record<string, string> = {}) {
    for (const [key, value] of Object.entries(initial)) this.entries.set(key, value);
  }

  getItem(key: string): string | null {
    return this.entries.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('quota');
    this.entries.set(key, value);
  }

  removeItem(key: string): void {
    this.entries.delete(key);
  }

  key(index: number): string | null {
    return Array.from(this.entries.keys())[index] ?? null;
  }

  get length(): number {
    return this.entries.size;
  }
}

describe('gameplay preferences', () => {
  it('starts from clean defaults and round-trips valid preferences', () => {
    const storage = new MemoryStorage();
    expect(loadPreferences(storage)).toEqual(DEFAULT_PREFERENCES);
    expect(DEFAULT_PREFERENCES.showNextHint).toBe(false);
    expect(DEFAULT_PREFERENCES.dimClicked).toBe(false);
    expect(DEFAULT_PREFERENCES.rotationMode).toBe('off');
    expect(DEFAULT_PREFERENCES.splitMergeLevel).toBe('off');
    expect(DEFAULT_PREFERENCES.irregularMorphLevel).toBe('off');
    expect(DEFAULT_PREFERENCES.irregularMorphSwap).toBe(true);
    const preferences: Preferences = {
      pattern: 'circle',
      colorInterference: true,
      rotationSpeed: 'fast',
      rotationMode: 'reverse',
      splitMergeLevel: 'off',
      irregularMorphLevel: 'off',
      irregularMorphSwap: true,
      reduceMotion: false,
      showNextHint: true,
      dimClicked: true,
    };
    expect(savePreferences(storage, preferences)).toBe(true);
    expect(loadPreferences(storage)).toEqual(preferences);
    expect(storage.getItem(PREFERENCES_KEY)).toContain('"pattern":"circle"');
  });

  it('falls back field-by-field for malformed preference data', () => {
    const storage = new MemoryStorage();
    for (const raw of ['not-json', '[]', 'null', '"text"']) {
      storage.setItem(PREFERENCES_KEY, raw);
      expect(loadPreferences(storage)).toEqual(DEFAULT_PREFERENCES);
    }
    storage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({
        pattern: 'bad',
        colorInterference: 'yes',
        rotationSpeed: 'fast',
        rotationMode: 'sideways',
        reduceMotion: true,
      }),
    );
    expect(loadPreferences(storage)).toEqual({
      ...DEFAULT_PREFERENCES,
      reduceMotion: true,
      rotationMode: 'off',
      rotationSpeed: 'off',
    });
  });

  it('keeps assistance toggles off for older saved preferences and rejects non-boolean values', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({
        pattern: 'circle',
        colorInterference: true,
        rotationSpeed: 'fast',
        reduceMotion: false,
      }),
    );
    expect(loadPreferences(storage)).toEqual({
      ...DEFAULT_PREFERENCES,
      pattern: 'circle',
      colorInterference: true,
      rotationSpeed: 'fast',
      rotationMode: 'same',
    });

    storage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({ pattern: 'circle', rotationSpeed: 'fast', rotationMode: 'off' }),
    );
    expect(loadPreferences(storage)).toMatchObject({
      pattern: 'circle',
      rotationMode: 'off',
      rotationSpeed: 'off',
    });

    storage.setItem(PREFERENCES_KEY, JSON.stringify({ showNextHint: 'yes', dimClicked: 1 }));
    expect(loadPreferences(storage)).toMatchObject({
      showNextHint: false,
      dimClicked: false,
    });
  });

  it('reports failed preference writes without throwing', () => {
    const storage = new MemoryStorage();
    storage.failWrites = true;
    expect(savePreferences(storage, DEFAULT_PREFERENCES)).toBe(false);
  });

  it('applies shape-aware one-click interference presets without changing the board pattern', () => {
    expect(INTERFERENCE_PRESETS.grid.high).toMatchObject({
      colorInterference: true,
      rotationMode: 'off',
      rotationSpeed: 'off',
      splitMergeLevel: 'high',
    });
    expect(INTERFERENCE_PRESETS.irregular.high).toMatchObject({
      colorInterference: true,
      rotationMode: 'off',
      rotationSpeed: 'off',
      splitMergeLevel: 'off',
      irregularMorphLevel: 'high',
      irregularMorphSwap: true,
    });
    expect(INTERFERENCE_PRESETS.circle.high).toMatchObject({
      colorInterference: true,
      rotationMode: 'reverse',
      rotationSpeed: 'fast',
      splitMergeLevel: 'off',
    });

    const gridBase: Preferences = {
      ...DEFAULT_PREFERENCES,
      pattern: 'grid',
      splitMergeLevel: 'medium',
      reduceMotion: true,
    };
    expect(applyInterferencePreset(gridBase, 'none')).toMatchObject({
      pattern: 'grid',
      colorInterference: false,
      splitMergeLevel: 'off',
    });
    expect(applyInterferencePreset(gridBase, 'high')).toMatchObject({
      pattern: 'grid',
      colorInterference: true,
      rotationMode: 'off',
      rotationSpeed: 'off',
      splitMergeLevel: 'high',
      reduceMotion: true,
    });

    const circleBase: Preferences = { ...DEFAULT_PREFERENCES, pattern: 'circle' };
    expect(applyInterferencePreset(circleBase, 'medium')).toMatchObject({
      pattern: 'circle',
      colorInterference: true,
      rotationMode: 'same',
      rotationSpeed: 'slow',
      splitMergeLevel: 'off',
    });
    expect(applyInterferencePreset(circleBase, 'high')).toMatchObject({
      pattern: 'circle',
      colorInterference: true,
      rotationMode: 'reverse',
      rotationSpeed: 'fast',
    });

    const irregularBase: Preferences = { ...DEFAULT_PREFERENCES, pattern: 'irregular' };
    expect(applyInterferencePreset(irregularBase, 'high')).toMatchObject({
      pattern: 'irregular',
      colorInterference: true,
      rotationMode: 'off',
      rotationSpeed: 'off',
      splitMergeLevel: 'off',
      irregularMorphLevel: 'high',
      irregularMorphSwap: true,
    });
    expect(applyInterferencePreset(irregularBase, 'low')).toMatchObject({
      pattern: 'irregular',
      colorInterference: true,
      irregularMorphLevel: 'low',
      irregularMorphSwap: true,
    });
    expect(applyInterferencePreset(irregularBase, 'none')).toMatchObject({
      pattern: 'irregular',
      colorInterference: false,
      irregularMorphLevel: 'off',
      irregularMorphSwap: true,
    });

    expect(matchInterferenceLevel(applyInterferencePreset(gridBase, 'high'))).toBe('high');
    expect(matchInterferenceLevel(applyInterferencePreset(circleBase, 'high'))).toBe('high');
    expect(matchInterferenceLevel(applyInterferencePreset(irregularBase, 'high'))).toBe('high');
    expect(matchInterferenceLevel(DEFAULT_PREFERENCES)).toBe('none');
  });

  it('keeps applicable controls independent and reports custom combinations per shape', () => {
    const custom: Preferences = {
      ...DEFAULT_PREFERENCES,
      pattern: 'circle',
      colorInterference: true,
      rotationMode: 'same',
      rotationSpeed: 'fast',
    };
    expect(matchInterferenceLevel(custom)).toBeNull();
    expect(
      matchInterferenceLevel({
        ...DEFAULT_PREFERENCES,
        pattern: 'circle',
        colorInterference: true,
      }),
    ).toBe('low');
    expect(
      matchInterferenceLevel({
        ...DEFAULT_PREFERENCES,
        pattern: 'irregular',
        colorInterference: true,
        irregularMorphLevel: 'high',
        irregularMorphSwap: true,
        rotationMode: 'whole',
        rotationSpeed: 'fast',
      }),
    ).toBe('high');
    expect(
      matchInterferenceLevel({
        ...DEFAULT_PREFERENCES,
        pattern: 'irregular',
        colorInterference: true,
        irregularMorphLevel: 'high',
        irregularMorphSwap: false,
      }),
    ).toBeNull();
    expect(
      matchInterferenceLevel({
        ...DEFAULT_PREFERENCES,
        pattern: 'irregular',
        colorInterference: false,
        irregularMorphLevel: 'medium',
      }),
    ).toBeNull();
    expect(
      matchInterferenceLevel({
        ...DEFAULT_PREFERENCES,
        pattern: 'irregular',
        colorInterference: false,
        irregularMorphLevel: 'off',
        irregularMorphSwap: false,
      }),
    ).toBe('none');
    expect(
      matchInterferenceLevel({
        ...DEFAULT_PREFERENCES,
        pattern: 'grid',
        colorInterference: true,
        splitMergeLevel: 'medium',
      }),
    ).toBe('medium');
    expect(
      matchInterferenceLevel({
        ...DEFAULT_PREFERENCES,
        pattern: 'grid',
        colorInterference: true,
        splitMergeLevel: 'low',
      }),
    ).toBeNull();
  });

  it('normalizes invalid hidden values when switching board shape', () => {
    const circleReverse: Preferences = {
      ...DEFAULT_PREFERENCES,
      pattern: 'circle',
      colorInterference: true,
      rotationMode: 'reverse',
      rotationSpeed: 'fast',
    };
    expect(normalizePreferencesForPattern(circleReverse, 'grid')).toMatchObject({
      pattern: 'grid',
      colorInterference: true,
      rotationMode: 'off',
      rotationSpeed: 'off',
      splitMergeLevel: 'off',
    });
    expect(normalizePreferencesForPattern(circleReverse, 'irregular')).toMatchObject({
      pattern: 'irregular',
      rotationMode: 'off',
      rotationSpeed: 'off',
      splitMergeLevel: 'off',
      irregularMorphLevel: 'off',
      irregularMorphSwap: true,
    });

    const gridSplit: Preferences = {
      ...DEFAULT_PREFERENCES,
      pattern: 'grid',
      colorInterference: true,
      splitMergeLevel: 'high',
    };
    expect(normalizePreferencesForPattern(gridSplit, 'circle')).toMatchObject({
      pattern: 'circle',
      rotationMode: 'off',
      rotationSpeed: 'off',
      splitMergeLevel: 'off',
      irregularMorphLevel: 'off',
      irregularMorphSwap: true,
    });
    const irregularWhole: Preferences = {
      ...DEFAULT_PREFERENCES,
      pattern: 'irregular',
      rotationMode: 'whole',
      rotationSpeed: 'slow',
    };
    expect(normalizePreferencesForPattern(irregularWhole, 'circle')).toMatchObject({
      pattern: 'circle',
      rotationMode: 'off',
      rotationSpeed: 'off',
      splitMergeLevel: 'off',
    });

    const irregularMorph: Preferences = {
      ...DEFAULT_PREFERENCES,
      pattern: 'irregular',
      colorInterference: true,
      irregularMorphLevel: 'high',
      irregularMorphSwap: false,
      rotationMode: 'whole',
      rotationSpeed: 'fast',
    };
    expect(normalizePreferencesForPattern(irregularMorph, 'grid')).toMatchObject({
      pattern: 'grid',
      colorInterference: true,
      irregularMorphLevel: 'off',
      irregularMorphSwap: true,
      rotationMode: 'off',
      rotationSpeed: 'off',
    });
    expect(normalizePreferencesForPattern(irregularMorph, 'irregular')).toMatchObject({
      pattern: 'irregular',
      irregularMorphLevel: 'high',
      irregularMorphSwap: false,
      rotationMode: 'off',
      rotationSpeed: 'off',
      splitMergeLevel: 'off',
    });
    expect(normalizePreferencesForPattern(irregularMorph, 'circle')).toMatchObject({
      pattern: 'circle',
      irregularMorphLevel: 'off',
      irregularMorphSwap: true,
      rotationMode: 'off',
      rotationSpeed: 'off',
      splitMergeLevel: 'off',
    });
  });
});
