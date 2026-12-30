import { describe, expect, it } from 'vitest';
import {
  DAILY_GOALS,
  DIFFICULTIES,
  PREP_OPTIONS,
  TIMED_DURATIONS,
  createInitialState,
  dispatch,
  generateGrid,
} from '../src/engine';
import type { Difficulty, EngineAction, EngineConfig, EngineEnv, EngineState } from '../src/engine';

function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function makeConfig(overrides: Partial<EngineConfig> = {}): EngineConfig {
  return { mode: 'chrono', difficulty: 3, timedDuration: 30, prepSeconds: 3, ...overrides };
}

function setup(overrides: Partial<EngineConfig> = {}, start = 1000) {
  const clock = { now: start };
  const env: EngineEnv = { rng: seededRng(42), now: () => clock.now };
  const state = createInitialState(makeConfig(overrides), env.rng);
  return { env, clock, state };
}

function run(state: EngineState, env: EngineEnv, action: EngineAction): EngineState {
  return dispatch(state, action, env);
}

function startRunning(overrides: Partial<EngineConfig> = {}, start = 1000) {
  const context = setup({ prepSeconds: 0, ...overrides }, start);
  return { ...context, state: run(context.state, context.env, { type: 'START' }) };
}

function clickAll(state: EngineState, env: EngineEnv, difficulty: Difficulty): EngineState {
  let next = state;
  const total = difficulty * difficulty;
  for (let value = 1; value <= total; value += 1) {
    next = run(next, env, { type: 'CELL', value });
  }
  return next;
}

describe('options and deterministic grid generation', () => {
  it('exposes the supported option sets', () => {
    expect(DIFFICULTIES).toEqual([3, 5, 7]);
    expect(TIMED_DURATIONS).toEqual([15, 30, 45, 60, 90, 120]);
    expect(PREP_OPTIONS).toEqual([0, 1, 3, 5]);
    expect(DAILY_GOALS).toEqual([1, 3, 5]);
  });

  it('builds shuffled permutations for every difficulty', () => {
    for (const size of DIFFICULTIES) {
      const grid = generateGrid(size, seededRng(7), null);
      expect(grid).toHaveLength(size * size);
      expect([...grid].sort((a, b) => a - b)).toEqual(
        Array.from({ length: size * size }, (_, index) => index + 1),
      );
    }
  });

  it('never returns the exact same adjacent arrangement for the same size', () => {
    const rng = seededRng(123);
    let previous = generateGrid(5, rng, null);
    for (let index = 0; index < 200; index += 1) {
      const next = generateGrid(5, rng, previous);
      expect(next).not.toEqual(previous);
      previous = next;
    }
  });

  it('uses a deterministic fallback when the RNG is constant', () => {
    const constant = () => 0;
    const first = generateGrid(3, constant, null);
    const second = generateGrid(3, constant, first);
    const third = generateGrid(3, constant, second);
    expect(second).not.toEqual(first);
    expect(third).not.toEqual(second);
    expect([...third].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('regenerates when the previous grid had another size or invalid RNG values', () => {
    const small = generateGrid(3, seededRng(1), null);
    const large = generateGrid(5, seededRng(2), small);
    expect(large).toHaveLength(25);
    const fallbackValues = [Number.NaN, Number.POSITIVE_INFINITY, -1, 0.5];
    let index = 0;
    const weird = generateGrid(3, () => fallbackValues[index++ % fallbackValues.length] ?? 0, null);
    expect([...weird].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('handles fallback where the ascending grid equals the previous grid', () => {
    const ascending = generateGrid(3, () => 0, null);
    // Drive the retry loop into the deterministic branch by returning a
    // constant sequence whose first candidate equals the previous grid.
    const result = generateGrid(3, () => 0, ascending);
    expect(result).not.toEqual(ascending);
  });
});

describe('idle, preparation and countdown', () => {
  it('creates an idle preview and ignores clicks/ticks before start', () => {
    const { env, state } = setup({ mode: 'timed', timedDuration: 45 });
    expect(state.phase).toBe('idle');
    expect(state.grid).toHaveLength(9);
    expect(state.startedAt).toBeNull();
    expect(state.result).toBeNull();
    expect(state.timeLeftMs).toBe(45000);
    expect(run(state, env, { type: 'TICK', deltaMs: 1000 })).toBe(state);
    expect(run(state, env, { type: 'CELL', value: 1 })).toBe(state);
    expect(run(state, env, { type: 'PAUSE' })).toBe(state);
    expect(run(state, env, { type: 'RESUME' })).toBe(state);
    expect(run(state, env, { type: 'RESTART' })).toBe(state);
    expect(run(state, env, { type: 'CANCEL' })).toBe(state);
    expect(run(state, env, { type: 'HIDDEN' })).toBe(state);
    const reset = run(state, env, { type: 'RESET' });
    expect(reset).not.toBe(state);
    expect(reset.phase).toBe('idle');
    expect(reset.grid).not.toEqual(state.grid);
    expect(reset.totalActiveMs).toBe(0);
    expect(reset.errors).toBe(0);
    expect(reset.result).toBeNull();
    expect(reset.config).toEqual(state.config);
  });

  it('starts with a blocking preparation countdown, then runs without consuming prep time', () => {
    const { env, state, clock } = setup({ prepSeconds: 3 }, 1000);
    const started = run(state, env, { type: 'START' });
    expect(started.phase).toBe('preparing');
    expect(started.startedAt).toBe(1000);
    expect(started.prepTotalMs).toBe(3000);
    expect(started.prepRemainingMs).toBe(3000);
    expect(started.grid).not.toEqual(state.grid);

    const blocked = run(started, env, { type: 'CELL', value: 1 });
    expect(blocked).toBe(started);
    expect(run(started, env, { type: 'PAUSE' }).phase).toBe('preparing');

    const almost = run(started, env, { type: 'TICK', deltaMs: 2999 });
    expect(almost.phase).toBe('preparing');
    expect(almost.prepRemainingMs).toBe(1);
    expect(almost.roundTimeMs).toBe(0);
    expect(almost.timeLeftMs).toBe(0);

    clock.now = 2500;
    const running = run(almost, env, { type: 'TICK', deltaMs: 1 });
    expect(running.phase).toBe('running');
    expect(running.prepRemainingMs).toBe(0);
    expect(running.roundTimeMs).toBe(0);
    expect(running.totalActiveMs).toBe(0);
    expect(running.startedAt).toBe(1000);
  });

  it('supports every preparation option from idle', () => {
    for (const prepSeconds of PREP_OPTIONS) {
      const { env, state } = setup({ prepSeconds });
      const started = run(state, env, { type: 'START' });
      if (prepSeconds === 0) {
        expect(started.phase).toBe('running');
        expect(started.prepTotalMs).toBe(0);
        expect(started.prepRemainingMs).toBe(0);
      } else {
        expect(started.phase).toBe('preparing');
        expect(started.prepTotalMs).toBe(prepSeconds * 1000);
        expect(started.prepRemainingMs).toBe(prepSeconds * 1000);
      }
    }
  });

  it('changes the preparation setting while idle', () => {
    const { env, state } = setup({ prepSeconds: 3 });
    const updated = run(state, env, { type: 'SET_PREP_SECONDS', prepSeconds: 5 });
    expect(updated.phase).toBe('idle');
    expect(updated.config.prepSeconds).toBe(5);
    expect(updated.prepTotalMs).toBe(5000);
    expect(updated.prepRemainingMs).toBe(5000);
  });

  it('folds preparation overflow into running time for chrono', () => {
    const { env, state } = setup({ mode: 'chrono', prepSeconds: 3 }, 1000);
    const started = run(state, env, { type: 'START' });
    const advanced = run(started, env, { type: 'TICK', deltaMs: 3500 });
    expect(advanced.phase).toBe('running');
    expect(advanced.roundTimeMs).toBe(500);
    expect(advanced.totalActiveMs).toBe(500);
  });

  it('folds preparation overflow into timed remaining time and can finish immediately', () => {
    const { env, state } = setup({ mode: 'timed', timedDuration: 15, prepSeconds: 3 }, 1000);
    const started = run(state, env, { type: 'START' });
    const advanced = run(started, env, { type: 'TICK', deltaMs: 3500 });
    expect(advanced.phase).toBe('running');
    expect(advanced.timeLeftMs).toBe(14500);
    expect(advanced.totalActiveMs).toBe(500);

    const expired = run(started, env, { type: 'TICK', deltaMs: 20000 });
    expect(expired.phase).toBe('finished');
    expect(expired.timeLeftMs).toBe(0);
    expect(expired.totalActiveMs).toBe(15000);
    expect(expired.result?.rounds).toBe(0);
    expect(expired.result?.totalTimeMs).toBe(15000);
  });

  it('ignores invalid or non-positive tick deltas', () => {
    const { env, state } = startRunning({ prepSeconds: 0 }, 1000);
    for (const deltaMs of [0, -100, Number.NaN, Number.POSITIVE_INFINITY]) {
      const result = run(state, env, { type: 'TICK', deltaMs });
      expect(result).toBe(state);
    }
  });
});

describe('pause, resume, hide, cancel and restart', () => {
  it('freezes running time while paused and resumes without re-preparing', () => {
    const { env, clock } = startRunning({ prepSeconds: 0, mode: 'chrono' }, 1000);
    let state = run(run(setup({ prepSeconds: 0 }).state, env, { type: 'START' }), env, {
      type: 'TICK',
      deltaMs: 1200,
    });
    const paused = run(state, env, { type: 'PAUSE' });
    expect(paused.phase).toBe('paused');
    expect(paused.pausedFrom).toBe('running');
    expect(paused.roundTimeMs).toBe(1200);
    const frozen = run(paused, env, { type: 'TICK', deltaMs: 5000 });
    expect(frozen).toBe(paused);

    clock.now = 4000;
    state = run(frozen, env, { type: 'RESUME' });
    expect(state.phase).toBe('running');
    expect(state.pausedFrom).toBeNull();
    expect(state.prepRemainingMs).toBe(0);
    state = run(state, env, { type: 'TICK', deltaMs: 300 });
    expect(state.roundTimeMs).toBe(1500);
  });

  it('auto-pauses a running session on HIDDEN and stays paused until resumed', () => {
    const { env, state: initial } = setup(
      { prepSeconds: 0, mode: 'timed', timedDuration: 15 },
      1000,
    );
    let state = run(initial, env, { type: 'START' });
    state = run(state, env, { type: 'TICK', deltaMs: 500 });
    const hidden = run(state, env, { type: 'HIDDEN' });
    expect(hidden.phase).toBe('paused');
    expect(hidden.pausedFrom).toBe('running');
    expect(hidden.timeLeftMs).toBe(14500);
    expect(run(hidden, env, { type: 'TICK', deltaMs: 5000 })).toBe(hidden);
    expect(run(hidden, env, { type: 'HIDDEN' })).toBe(hidden);
    const resumed = run(hidden, env, { type: 'RESUME' });
    expect(resumed.phase).toBe('running');
    const after = run(resumed, env, { type: 'TICK', deltaMs: 200 });
    expect(after.timeLeftMs).toBe(14300);
  });

  it('auto-pauses and resumes preparation without restarting it', () => {
    const { env, state: initial } = setup({ prepSeconds: 3 }, 1000);
    let state = run(initial, env, { type: 'START' });
    state = run(state, env, { type: 'TICK', deltaMs: 1000 });
    const hidden = run(state, env, { type: 'HIDDEN' });
    expect(hidden.phase).toBe('paused');
    expect(hidden.pausedFrom).toBe('preparing');
    expect(hidden.prepRemainingMs).toBe(2000);
    expect(run(hidden, env, { type: 'TICK', deltaMs: 5000 })).toBe(hidden);
    const resumed = run(hidden, env, { type: 'RESUME' });
    expect(resumed.phase).toBe('preparing');
    expect(resumed.prepRemainingMs).toBe(2000);
    const running = run(resumed, env, { type: 'TICK', deltaMs: 2000 });
    expect(running.phase).toBe('running');
    expect(running.roundTimeMs).toBe(0);
  });

  it('does not auto-pause idle, paused or finished states', () => {
    const idle = setup();
    expect(run(idle.state, idle.env, { type: 'HIDDEN' })).toBe(idle.state);
  });

  it('cancels preparation and paused preparation with no result', () => {
    const { env, state: initial } = setup({ prepSeconds: 3 }, 1000);
    let state = run(initial, env, { type: 'START' });
    state = run(state, env, { type: 'TICK', deltaMs: 500 });
    const cancelled = run(state, env, { type: 'CANCEL' });
    expect(cancelled.phase).toBe('idle');
    expect(cancelled.result).toBeNull();
    expect(cancelled.startedAt).toBeNull();
    expect(cancelled.roundRecords).toEqual([]);
    expect(cancelled.grid).not.toEqual(state.grid);

    const hidden = run(state, env, { type: 'HIDDEN' });
    const cancelledFromPause = run(hidden, env, { type: 'CANCEL' });
    expect(cancelledFromPause.phase).toBe('idle');
    expect(cancelledFromPause.result).toBeNull();
  });

  it('ignores cancel while running or while paused from running', () => {
    const { env, state } = startRunning({ prepSeconds: 0 });
    expect(run(state, env, { type: 'CANCEL' })).toBe(state);
    const paused = run(state, env, { type: 'PAUSE' });
    expect(run(paused, env, { type: 'CANCEL' })).toBe(paused);
  });

  it('restarts from any active phase, resets counters and draws a new grid', () => {
    const { env, state: initial, clock } = setup({ prepSeconds: 3 }, 1000);
    let state = run(initial, env, { type: 'START' });
    state = run(state, env, { type: 'TICK', deltaMs: 3000 });
    state = run(state, env, { type: 'CELL', value: 1 });
    state = run(state, env, { type: 'CELL', value: 99 });
    state = run(state, env, { type: 'TICK', deltaMs: 800 });
    const oldGrid = state.grid;
    clock.now = 5000;
    const restarted = run(state, env, { type: 'RESTART' });
    expect(restarted.phase).toBe('preparing');
    expect(restarted.startedAt).toBe(5000);
    expect(restarted.grid).not.toEqual(oldGrid);
    expect(restarted.roundTimeMs).toBe(0);
    expect(restarted.correctClicks).toBe(0);
    expect(restarted.errors).toBe(0);
    expect(restarted.lastClick).toBeNull();
    expect(restarted.result).toBeNull();
    expect(restarted.prepRemainingMs).toBe(3000);

    const paused = run(restarted, env, { type: 'HIDDEN' });
    expect(run(paused, env, { type: 'RESTART' }).phase).toBe('preparing');
  });

  it('resets any active or paused phase to idle with fresh counters and a new grid', () => {
    const { env, state: initial, clock } = setup({ prepSeconds: 3, difficulty: 3 }, 1000);
    let state = run(initial, env, { type: 'START' });
    state = run(state, env, { type: 'TICK', deltaMs: 3000 });
    state = run(state, env, { type: 'CELL', value: 1 });
    state = run(state, env, { type: 'CELL', value: 99 });
    state = run(state, env, { type: 'TICK', deltaMs: 800 });
    const oldGrid = state.grid;
    const paused = run(state, env, { type: 'HIDDEN' });
    clock.now = 5000;
    const reset = run(paused, env, { type: 'RESET' });
    expect(reset.phase).toBe('idle');
    expect(reset.grid).not.toEqual(oldGrid);
    expect(reset.totalActiveMs).toBe(0);
    expect(reset.roundTimeMs).toBe(0);
    expect(reset.correctClicks).toBe(0);
    expect(reset.errors).toBe(0);
    expect(reset.lastClick).toBeNull();
    expect(reset.result).toBeNull();
    expect(reset.pausedFrom).toBeNull();
    expect(reset.startedAt).toBeNull();
    expect(reset.finishedAt).toBeNull();
    expect(reset.prepRemainingMs).toBe(3000);
    expect(reset.config).toEqual(paused.config);
  });

  it('ignores START while already active and allows a new group after finishing', () => {
    const { env, state: initial } = setup({ prepSeconds: 0, difficulty: 3 }, 1000);
    const running = run(initial, env, { type: 'START' });
    expect(run(running, env, { type: 'START' })).toBe(running);
    const finished = clickAll(running, env, 3);
    expect(finished.phase).toBe('finished');
    expect(run(finished, env, { type: 'HIDDEN' })).toBe(finished);
    const again = run(finished, env, { type: 'START' });
    expect(again.phase).toBe('running');
    expect(again.result).toBeNull();
    expect(again.finishedAt).toBeNull();
    expect(again.grid).not.toEqual(finished.grid);
  });
});

describe('chrono sessions and click handling', () => {
  it('advances only on the expected number, counts errors and computes the result', () => {
    const { env, state: initial, clock } = setup({ prepSeconds: 0, difficulty: 3 }, 1000);
    clock.now = 2000;
    let state = run(initial, env, { type: 'START' });
    expect(state.phase).toBe('running');
    expect(state.startedAt).toBe(2000);
    state = run(state, env, { type: 'TICK', deltaMs: 1000 });
    state = run(state, env, { type: 'CELL', value: 1 });
    expect(state.expected).toBe(2);
    expect(state.correctClicks).toBe(1);
    expect(state.lastClick).toEqual({ value: 1, correct: true, seq: 1 });
    const wrong = run(state, env, { type: 'CELL', value: 1 });
    expect(wrong.expected).toBe(2);
    expect(wrong.correctClicks).toBe(1);
    expect(wrong.errors).toBe(1);
    expect(wrong.roundErrors).toBe(1);
    expect(wrong.lastClick).toEqual({ value: 1, correct: false, seq: 2 });
    expect(wrong.roundTimeMs).toBe(1000);
    expect(run(wrong, env, { type: 'CELL', value: 99 }).errors).toBe(2);
    state = run(wrong, env, { type: 'CELL', value: 99 });

    state = run(state, env, { type: 'TICK', deltaMs: 500 });
    for (let value = 2; value <= 9; value += 1) {
      state = run(state, env, { type: 'CELL', value });
    }
    expect(state.phase).toBe('finished');
    expect(state.finishedAt).toBe(2000);
    expect(state.expected).toBe(10);
    const result = state.result!;
    expect(result).toMatchObject({
      mode: 'chrono',
      difficulty: 3,
      timedDuration: null,
      startedAt: 2000,
      finishedAt: 2000,
      rounds: 1,
      totalTimeMs: 1500,
      correctClicks: 9,
      errors: 2,
      averageRoundTimeMs: 1500,
    });
    expect(result.accuracy).toBeCloseTo(9 / 11);
    expect(result.roundRecords).toEqual([{ timeMs: 1500, errors: 2 }]);
    expect(run(state, env, { type: 'CELL', value: 10 })).toBe(state);
  });

  it('measures only running time: preparation and pauses are excluded', () => {
    const { env, state: initial } = setup({ prepSeconds: 3, difficulty: 3 }, 1000);
    let state = run(initial, env, { type: 'START' });
    state = run(state, env, { type: 'TICK', deltaMs: 3000 });
    state = run(state, env, { type: 'TICK', deltaMs: 700 });
    state = run(state, env, { type: 'PAUSE' });
    state = run(state, env, { type: 'TICK', deltaMs: 4000 });
    state = run(state, env, { type: 'RESUME' });
    state = run(state, env, { type: 'TICK', deltaMs: 300 });
    state = clickAll(state, env, 3);
    expect(state.result?.totalTimeMs).toBe(1000);
    expect(state.result?.averageRoundTimeMs).toBe(1000);
    expect(state.result?.accuracy).toBe(1);
  });

  it('keeps previous results immutable and records sequential click numbers', () => {
    const { env, state: initial } = setup({ prepSeconds: 0, difficulty: 3 }, 1000);
    const finished = clickAll(run(initial, env, { type: 'START' }), env, 3);
    const snapshot = JSON.parse(JSON.stringify(finished.result)) as unknown;
    const again = run(finished, env, { type: 'RESTART' });
    run(again, env, { type: 'CELL', value: 1 });
    expect(finished.result).toEqual(snapshot);
  });
});

describe('timed challenge sessions', () => {
  it('prepares once per group and starts each new round immediately without preparation', () => {
    const {
      env,
      state: initial,
      clock,
    } = setup({ prepSeconds: 3, mode: 'timed', difficulty: 3, timedDuration: 15 }, 1000);
    let state = run(initial, env, { type: 'START' });
    expect(state.phase).toBe('preparing');
    expect(state.timeLeftMs).toBe(15000);
    state = run(state, env, { type: 'TICK', deltaMs: 3000 });
    expect(state.phase).toBe('running');
    expect(state.timeLeftMs).toBe(15000);
    state = run(state, env, { type: 'TICK', deltaMs: 1000 });
    const firstGrid = state.grid;
    clock.now = 5000;
    state = clickAll(state, env, 3);
    expect(state.phase).toBe('running');
    expect(state.expected).toBe(1);
    expect(state.grid).not.toEqual(firstGrid);
    expect(state.roundTimeMs).toBe(0);
    expect(state.roundErrors).toBe(0);
    expect(state.roundRecords).toEqual([{ timeMs: 1000, errors: 0 }]);
    expect(state.timeLeftMs).toBe(14000);
    expect(state.result).toBeNull();

    state = run(state, env, { type: 'TICK', deltaMs: 2000 });
    state = clickAll(state, env, 3);
    expect(state.phase).toBe('running');
    expect(state.roundRecords).toEqual([
      { timeMs: 1000, errors: 0 },
      { timeMs: 2000, errors: 0 },
    ]);
    expect(state.timeLeftMs).toBe(12000);
  });

  it('finishes at the deadline, includes partial-round clicks in accuracy and keeps only complete rounds', () => {
    const {
      env,
      state: initial,
      clock,
    } = setup({ prepSeconds: 0, mode: 'timed', difficulty: 3, timedDuration: 15 }, 1000);
    let state = run(initial, env, { type: 'START' });
    state = run(state, env, { type: 'TICK', deltaMs: 1000 });
    state = clickAll(state, env, 3);
    state = run(state, env, { type: 'TICK', deltaMs: 4000 });
    state = run(state, env, { type: 'CELL', value: 1 });
    state = run(state, env, { type: 'CELL', value: 1 }); // error
    state = run(state, env, { type: 'CELL', value: 2 });
    clock.now = 9000;
    state = run(state, env, { type: 'TICK', deltaMs: 10000 });
    expect(state.phase).toBe('finished');
    expect(state.timeLeftMs).toBe(0);
    const result = state.result!;
    expect(result.mode).toBe('timed');
    expect(result.timedDuration).toBe(15);
    expect(result.rounds).toBe(1);
    expect(result.roundRecords).toEqual([{ timeMs: 1000, errors: 0 }]);
    expect(result.totalTimeMs).toBe(15000);
    expect(result.correctClicks).toBe(11);
    expect(result.errors).toBe(1);
    expect(result.accuracy).toBeCloseTo(11 / 12);
    expect(result.averageRoundTimeMs).toBe(1000);
    expect(result.finishedAt).toBe(9000);
  });

  it('records a zero-round timeout with no clicks as null accuracy and average', () => {
    const { env, state: initial } = setup(
      { prepSeconds: 0, mode: 'timed', difficulty: 5, timedDuration: 30 },
      1000,
    );
    let state = run(initial, env, { type: 'START' });
    state = run(state, env, { type: 'TICK', deltaMs: 29999 });
    expect(state.phase).toBe('running');
    expect(state.timeLeftMs).toBe(1);
    state = run(state, env, { type: 'TICK', deltaMs: 1 });
    expect(state.phase).toBe('finished');
    const result = state.result!;
    expect(result.rounds).toBe(0);
    expect(result.roundRecords).toEqual([]);
    expect(result.correctClicks).toBe(0);
    expect(result.errors).toBe(0);
    expect(result.accuracy).toBeNull();
    expect(result.averageRoundTimeMs).toBeNull();
    expect(result.totalTimeMs).toBe(30000);
    expect(run(state, env, { type: 'TICK', deltaMs: 1000 })).toBe(state);
    expect(run(state, env, { type: 'CELL', value: 1 })).toBe(state);
  });

  it('records numeric accuracy without completed rounds when partial clicks exist', () => {
    const { env, state: initial } = setup(
      { prepSeconds: 0, mode: 'timed', difficulty: 3, timedDuration: 15 },
      1000,
    );
    let state = run(initial, env, { type: 'START' });
    state = run(state, env, { type: 'CELL', value: 1 });
    state = run(state, env, { type: 'CELL', value: 5 });
    state = run(state, env, { type: 'TICK', deltaMs: 15000 });
    expect(state.phase).toBe('finished');
    expect(state.result?.rounds).toBe(0);
    expect(state.result?.correctClicks).toBe(1);
    expect(state.result?.errors).toBe(1);
    expect(state.result?.accuracy).toBe(0.5);
    expect(state.result?.averageRoundTimeMs).toBeNull();
  });

  it('supports every timed duration and every difficulty', () => {
    for (const timedDuration of TIMED_DURATIONS) {
      for (const difficulty of DIFFICULTIES) {
        const { env, state: initial } = setup({
          prepSeconds: 0,
          mode: 'timed',
          difficulty,
          timedDuration,
        });
        let state = run(initial, env, { type: 'START' });
        expect(state.timeLeftMs).toBe(timedDuration * 1000);
        state = run(state, env, { type: 'TICK', deltaMs: timedDuration * 1000 - 1 });
        expect(state.phase).toBe('running');
        state = run(state, env, { type: 'TICK', deltaMs: 1 });
        expect(state.phase).toBe('finished');
        expect(state.result?.rounds).toBe(0);
        state = clickAll(run(initial, env, { type: 'START' }), env, difficulty);
        expect(state.phase).toBe('running');
        expect(state.roundRecords).toHaveLength(1);
      }
    }
  });

  it('ignores clicks if time is already exhausted before the next tick', () => {
    const { env, state: initial } = setup(
      { prepSeconds: 0, mode: 'timed', difficulty: 3, timedDuration: 15 },
      1000,
    );
    const running = run(initial, env, { type: 'START' });
    const zero = { ...running, timeLeftMs: 0 };
    expect(run(zero, env, { type: 'CELL', value: 1 })).toBe(zero);
  });
});

describe('configuration changes and aborts', () => {
  it('updates idle settings and resets time previews', () => {
    const { env, state } = setup({ mode: 'chrono', difficulty: 3, timedDuration: 30 });
    const bigger = run(state, env, { type: 'SET_DIFFICULTY', difficulty: 5 });
    expect(bigger.phase).toBe('idle');
    expect(bigger.config.difficulty).toBe(5);
    expect(bigger.grid).toHaveLength(25);
    expect(bigger.grid).not.toEqual(state.grid);

    const timed = run(bigger, env, { type: 'SET_MODE', mode: 'timed' });
    expect(timed.phase).toBe('idle');
    expect(timed.config.mode).toBe('timed');
    expect(timed.timeLeftMs).toBe(30000);
    expect(timed.grid).toEqual(bigger.grid);

    const longer = run(timed, env, { type: 'SET_TIMED_DURATION', timedDuration: 120 });
    expect(longer.config.timedDuration).toBe(120);
    expect(longer.timeLeftMs).toBe(120000);

    const chrono = run(longer, env, { type: 'SET_MODE', mode: 'chrono' });
    expect(chrono.timeLeftMs).toBe(0);
  });

  it('aborts active groups without a result when settings change', () => {
    for (const phase of ['preparing', 'running', 'paused'] as const) {
      const context = setup({ prepSeconds: 3, difficulty: 3, mode: 'chrono' }, 1000);
      let state = run(context.state, context.env, { type: 'START' });
      if (phase !== 'preparing') state = run(state, context.env, { type: 'TICK', deltaMs: 3000 });
      if (phase === 'paused') state = run(state, context.env, { type: 'HIDDEN' });
      expect(state.phase).toBe(phase);
      const changed = run(state, context.env, { type: 'SET_DIFFICULTY', difficulty: 5 });
      expect(changed.phase).toBe('idle');
      expect(changed.result).toBeNull();
      expect(changed.startedAt).toBeNull();
      expect(changed.roundTimeMs).toBe(0);
      expect(changed.roundRecords).toEqual([]);
      expect(changed.config.difficulty).toBe(5);
      expect(changed.grid).toHaveLength(25);
    }
  });

  it('aborts when preparation/mode/duration changes during preparation', () => {
    const { env, state: initial } = setup({ prepSeconds: 3, mode: 'chrono', difficulty: 3 }, 1000);
    const started = run(initial, env, { type: 'START' });

    const prepChanged = run(started, env, { type: 'SET_PREP_SECONDS', prepSeconds: 5 });
    expect(prepChanged.phase).toBe('idle');
    expect(prepChanged.config.prepSeconds).toBe(5);
    expect(prepChanged.prepRemainingMs).toBe(5000);
    expect(prepChanged.result).toBeNull();

    const modeChanged = run(started, env, { type: 'SET_MODE', mode: 'timed' });
    expect(modeChanged.phase).toBe('idle');
    expect(modeChanged.config.mode).toBe('timed');
    expect(modeChanged.timeLeftMs).toBe(30000);
    expect(modeChanged.result).toBeNull();

    const durationChanged = run(started, env, { type: 'SET_TIMED_DURATION', timedDuration: 90 });
    expect(durationChanged.phase).toBe('idle');
    expect(durationChanged.config.timedDuration).toBe(90);
    expect(durationChanged.result).toBeNull();
  });

  it('returns finished state to idle and clears the result when settings change', () => {
    const { env, state: initial } = setup({ prepSeconds: 0, difficulty: 3 }, 1000);
    const finished = clickAll(run(initial, env, { type: 'START' }), env, 3);
    expect(finished.phase).toBe('finished');
    const changed = run(finished, env, { type: 'SET_MODE', mode: 'timed' });
    expect(changed.phase).toBe('idle');
    expect(changed.result).toBeNull();
    expect(changed.finishedAt).toBeNull();
    expect(changed.expected).toBe(1);
    expect(changed.config.mode).toBe('timed');
    expect(changed.timeLeftMs).toBe(30000);
    expect(changed.grid).not.toEqual(finished.grid);
  });

  it('ends chrono attempts without a result in every active phase', () => {
    for (const phase of ['preparing', 'running', 'paused'] as const) {
      const context = setup({ prepSeconds: 3, difficulty: 3, mode: 'chrono' }, 1000);
      let state = run(context.state, context.env, { type: 'START' });
      if (phase !== 'preparing') {
        state = run(state, context.env, { type: 'TICK', deltaMs: 3000 });
        state = run(state, context.env, { type: 'CELL', value: 1 });
      }
      if (phase === 'paused') state = run(state, context.env, { type: 'HIDDEN' });
      expect(state.phase).toBe(phase);

      const ended = run(state, context.env, { type: 'END' });
      expect(ended.phase).toBe('idle');
      expect(ended.result).toBeNull();
      expect(ended.roundRecords).toEqual([]);
      expect(ended.expected).toBe(1);
      expect(ended.roundTimeMs).toBe(0);
      expect(ended.totalActiveMs).toBe(0);
      expect(ended.correctClicks).toBe(0);
      expect(ended.errors).toBe(0);
      expect(ended.grid).not.toEqual(state.grid);
    }
  });

  it('settles completed timed rounds on early end and discards zero-round attempts', () => {
    const context = setup(
      { prepSeconds: 0, difficulty: 3, mode: 'timed', timedDuration: 30 },
      1000,
    );
    const running = run(context.state, context.env, { type: 'START' });
    const emptyEnded = run(running, context.env, { type: 'END' });
    expect(emptyEnded.phase).toBe('idle');
    expect(emptyEnded.result).toBeNull();

    let withRound = run(running, context.env, { type: 'TICK', deltaMs: 2000 });
    withRound = clickAll(withRound, context.env, 3);
    withRound = run(withRound, context.env, { type: 'TICK', deltaMs: 1300 });
    withRound = run(withRound, context.env, { type: 'CELL', value: 1 });
    withRound = run(withRound, context.env, { type: 'CELL', value: 9 });
    withRound = run(withRound, context.env, { type: 'HIDDEN' });
    expect(withRound.phase).toBe('paused');

    const ended = run(withRound, context.env, { type: 'END' });
    expect(ended.phase).toBe('finished');
    expect(ended.result).not.toBeNull();
    expect(ended.result?.rounds).toBe(1);
    expect(ended.result?.totalTimeMs).toBe(3300);
    expect(ended.result?.roundRecords).toHaveLength(1);
    expect(ended.result?.correctClicks).toBe(10);
    expect(ended.result?.errors).toBe(1);
    expect(ended.result?.accuracy).toBeCloseTo(10 / 11);
    expect(ended.timeLeftMs).toBe(26700);
    expect(run(ended, context.env, { type: 'END' })).toBe(ended);
  });

  it('ignores END while idle and keeps finished results intact', () => {
    const { env, state } = setup({ prepSeconds: 0, difficulty: 3 }, 1000);
    expect(run(state, env, { type: 'END' })).toBe(state);
    const finished = clickAll(run(state, env, { type: 'START' }), env, 3);
    expect(run(finished, env, { type: 'END' })).toBe(finished);
  });

  it('ignores out-of-range runtime setting payloads', () => {
    const { env, state } = setup();
    const invalid = [
      { type: 'SET_DIFFICULTY', difficulty: 4 },
      { type: 'SET_MODE', mode: 'other' },
      { type: 'SET_TIMED_DURATION', timedDuration: 20 },
      { type: 'SET_PREP_SECONDS', prepSeconds: 2 },
    ] as unknown as EngineAction[];
    for (const action of invalid) {
      expect(run(state, env, action)).toBe(state);
    }
  });
});
