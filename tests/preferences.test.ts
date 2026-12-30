import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFERENCES,
  INTERFERENCE_PRESETS,
  PREFERENCES_KEY,
  applyInterferencePreset,
  loadPreferences,
  matchInterferenceLevel,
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
    expect(DEFAULT_PREFERENCES.rotationMode).toBe('same');
    const preferences: Preferences = {
      pattern: 'circle',
      colorInterference: true,
      rotationSpeed: 'fast',
      rotationMode: 'reverse',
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
      rotationSpeed: 'fast',
      reduceMotion: true,
      rotationMode: 'same',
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

  it('applies one-click interference presets with high = irregular + color + rotation', () => {
    expect(INTERFERENCE_PRESETS.high).toEqual({
      pattern: 'irregular',
      colorInterference: true,
      rotationSpeed: 'medium',
    });
    const base: Preferences = { ...DEFAULT_PREFERENCES, reduceMotion: true };
    expect(applyInterferencePreset(base, 'none')).toEqual(base);
    expect(applyInterferencePreset(base, 'low')).toMatchObject({
      pattern: 'grid',
      colorInterference: true,
      rotationSpeed: 'off',
      reduceMotion: true,
    });
    expect(applyInterferencePreset(base, 'medium')).toMatchObject({
      pattern: 'irregular',
      colorInterference: true,
      rotationSpeed: 'off',
    });
    expect(applyInterferencePreset(base, 'high')).toMatchObject({
      pattern: 'irregular',
      colorInterference: true,
      rotationSpeed: 'medium',
      reduceMotion: true,
    });
    expect(matchInterferenceLevel(applyInterferencePreset(base, 'high'))).toBe('high');
    expect(matchInterferenceLevel(DEFAULT_PREFERENCES)).toBe('none');
  });

  it('keeps color, shape and rotation independent and reports custom combinations', () => {
    const custom: Preferences = {
      ...DEFAULT_PREFERENCES,
      pattern: 'circle',
      colorInterference: true,
      rotationSpeed: 'slow',
    };
    expect(matchInterferenceLevel(custom)).toBeNull();
    expect(
      matchInterferenceLevel({
        ...DEFAULT_PREFERENCES,
        pattern: 'circle',
        colorInterference: true,
      }),
    ).toBeNull();
    expect(
      matchInterferenceLevel({
        ...DEFAULT_PREFERENCES,
        pattern: 'irregular',
        colorInterference: false,
      }),
    ).toBeNull();
  });
});
