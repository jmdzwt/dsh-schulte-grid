/**
 * Pure Schulte-grid training engine.
 *
 * No DOM, storage, timers, or Math.random are used here: random numbers and
 * wall-clock timestamps are injected through EngineEnv so every transition is
 * deterministic in tests. Elapsed running time is driven by TICK actions; the
 * UI is responsible for firing a final TICK before dispatching user actions.
 */

export type Mode = 'chrono' | 'timed';
export type Difficulty = 3 | 5 | 7;
export type TimedDuration = 15 | 30 | 45 | 60 | 90 | 120;
export type PrepSeconds = 0 | 1 | 3 | 5;
export type DailyGoal = 1 | 3 | 5;
export type Phase = 'idle' | 'preparing' | 'running' | 'paused' | 'finished';

export const DIFFICULTIES: readonly Difficulty[] = [3, 5, 7];
export const TIMED_DURATIONS: readonly TimedDuration[] = [15, 30, 45, 60, 90, 120];
export const PREP_OPTIONS: readonly PrepSeconds[] = [0, 1, 3, 5];
export const DAILY_GOALS: readonly DailyGoal[] = [1, 3, 5];

export interface EngineConfig {
  mode: Mode;
  difficulty: Difficulty;
  timedDuration: TimedDuration;
  prepSeconds: PrepSeconds;
}

export interface EngineEnv {
  rng: () => number;
  now: () => number;
}

export interface RoundRecord {
  timeMs: number;
  errors: number;
}

export interface SessionResult {
  mode: Mode;
  difficulty: Difficulty;
  timedDuration: TimedDuration | null;
  startedAt: number;
  finishedAt: number;
  rounds: number;
  totalTimeMs: number;
  roundRecords: RoundRecord[];
  correctClicks: number;
  errors: number;
  accuracy: number | null;
  averageRoundTimeMs: number | null;
}

export interface LastClick {
  value: number;
  correct: boolean;
  seq: number;
}

export interface EngineState {
  phase: Phase;
  config: EngineConfig;
  grid: number[];
  expected: number;
  roundRecords: RoundRecord[];
  roundTimeMs: number;
  roundErrors: number;
  correctClicks: number;
  errors: number;
  totalActiveMs: number;
  timeLeftMs: number;
  prepRemainingMs: number;
  prepTotalMs: number;
  pausedFrom: 'preparing' | 'running' | null;
  lastClick: LastClick | null;
  clickSeq: number;
  startedAt: number | null;
  finishedAt: number | null;
  result: SessionResult | null;
}

export type EngineAction =
  | { type: 'START' }
  | { type: 'PAUSE' }
  | { type: 'RESUME' }
  | { type: 'RESTART' }
  | { type: 'CANCEL' }
  | { type: 'END' }
  | { type: 'RESET' }
  | { type: 'HIDDEN' }
  | { type: 'CELL'; value: number }
  | { type: 'TICK'; deltaMs: number }
  | { type: 'SET_DIFFICULTY'; difficulty: Difficulty }
  | { type: 'SET_MODE'; mode: Mode }
  | { type: 'SET_TIMED_DURATION'; timedDuration: TimedDuration }
  | { type: 'SET_PREP_SECONDS'; prepSeconds: PrepSeconds };

function samePermutation(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

function clampRandom(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Generate a shuffled 1..(size*size) grid whose order differs from the
 * previously displayed grid of the same size. A deterministic fallback keeps
 * the guarantee even if the injected RNG keeps producing the same order.
 */
export function generateGrid(
  size: Difficulty,
  rng: () => number,
  previous: readonly number[] | null,
): number[] {
  const count = size * size;
  let priorOfSameSize: readonly number[] | null = previous;
  if (priorOfSameSize && priorOfSameSize.length !== count) priorOfSameSize = null;

  for (let attempt = 0; attempt < 32; attempt += 1) {
    const cells = Array.from({ length: count }, (_, index) => index + 1);
    for (let i = count - 1; i > 0; i -= 1) {
      const j = Math.min(i, Math.floor(clampRandom(rng()) * (i + 1)));
      const a = cells[i]!;
      const b = cells[j]!;
      cells[i] = b;
      cells[j] = a;
    }
    if (!priorOfSameSize || !samePermutation(cells, priorOfSameSize)) return cells;
  }

  const ascending = Array.from({ length: count }, (_, index) => index + 1);
  if (!priorOfSameSize || !samePermutation(ascending, priorOfSameSize)) return ascending;
  const first = ascending[0]!;
  const second = ascending[1]!;
  ascending[0] = second;
  ascending[1] = first;
  return ascending;
}

function previewTimeLeft(config: EngineConfig): number {
  return config.mode === 'timed' ? config.timedDuration * 1000 : 0;
}

/** Create the initial idle state with a preview grid; nothing starts until START. */
export function createInitialState(config: EngineConfig, rng: () => number): EngineState {
  const grid = generateGrid(config.difficulty, rng, null);
  const prepTotalMs = config.prepSeconds * 1000;
  return {
    phase: 'idle',
    config: { ...config },
    grid,
    expected: 1,
    roundRecords: [],
    roundTimeMs: 0,
    roundErrors: 0,
    correctClicks: 0,
    errors: 0,
    totalActiveMs: 0,
    timeLeftMs: previewTimeLeft(config),
    prepRemainingMs: prepTotalMs,
    prepTotalMs,
    pausedFrom: null,
    lastClick: null,
    clickSeq: 0,
    startedAt: null,
    finishedAt: null,
    result: null,
  };
}

function resetToIdle(state: EngineState, config: EngineConfig, rng: () => number): EngineState {
  const grid = generateGrid(config.difficulty, rng, state.grid);
  const prepTotalMs = config.prepSeconds * 1000;
  return {
    phase: 'idle',
    config: { ...config },
    grid,
    expected: 1,
    roundRecords: [],
    roundTimeMs: 0,
    roundErrors: 0,
    correctClicks: 0,
    errors: 0,
    totalActiveMs: 0,
    timeLeftMs: previewTimeLeft(config),
    prepRemainingMs: prepTotalMs,
    prepTotalMs,
    pausedFrom: null,
    lastClick: null,
    clickSeq: 0,
    startedAt: null,
    finishedAt: null,
    result: null,
  };
}

function startGroup(
  state: EngineState,
  config: EngineConfig,
  env: EngineEnv,
  now: number,
): EngineState {
  const fresh = resetToIdle(state, config, env.rng);
  return {
    ...fresh,
    phase: fresh.prepTotalMs > 0 ? 'preparing' : 'running',
    startedAt: now,
  };
}

function finalize(state: EngineState, now: number, totalTimeMs: number): EngineState {
  const roundRecords = [...state.roundRecords];
  const rounds = roundRecords.length;
  const accuracy =
    state.correctClicks + state.errors > 0
      ? state.correctClicks / (state.correctClicks + state.errors)
      : null;
  const averageRoundTimeMs =
    rounds > 0 ? roundRecords.reduce((sum, item) => sum + item.timeMs, 0) / rounds : null;
  const result: SessionResult = {
    mode: state.config.mode,
    difficulty: state.config.difficulty,
    timedDuration: state.config.mode === 'timed' ? state.config.timedDuration : null,
    startedAt: state.startedAt ?? now,
    finishedAt: now,
    rounds,
    totalTimeMs,
    roundRecords,
    correctClicks: state.correctClicks,
    errors: state.errors,
    accuracy,
    averageRoundTimeMs,
  };
  return {
    ...state,
    phase: 'finished',
    finishedAt: now,
    result,
    pausedFrom: null,
    lastClick: state.lastClick,
  };
}

function advanceRunning(state: EngineState, deltaMs: number, now: number): EngineState {
  if (state.config.mode === 'chrono') {
    return {
      ...state,
      roundTimeMs: state.roundTimeMs + deltaMs,
      totalActiveMs: state.totalActiveMs + deltaMs,
    };
  }

  if (deltaMs < state.timeLeftMs) {
    return {
      ...state,
      roundTimeMs: state.roundTimeMs + deltaMs,
      totalActiveMs: state.totalActiveMs + deltaMs,
      timeLeftMs: state.timeLeftMs - deltaMs,
    };
  }

  const used = Math.max(0, state.timeLeftMs);
  const atZero: EngineState = {
    ...state,
    roundTimeMs: state.roundTimeMs + used,
    totalActiveMs: state.totalActiveMs + used,
    timeLeftMs: 0,
  };
  return finalize(atZero, now, state.config.timedDuration * 1000);
}

function patchConfig(
  state: EngineState,
  patch: Partial<EngineConfig>,
  rng: () => number,
): EngineState {
  const nextConfig: EngineConfig = { ...state.config, ...patch };
  const activeOrFinished =
    state.phase === 'preparing' ||
    state.phase === 'running' ||
    state.phase === 'paused' ||
    state.phase === 'finished';
  if (activeOrFinished) return resetToIdle(state, nextConfig, rng);

  if (nextConfig.difficulty !== state.config.difficulty) {
    return resetToIdle(state, nextConfig, rng);
  }
  const prepTotalMs = nextConfig.prepSeconds * 1000;
  return {
    ...state,
    config: nextConfig,
    timeLeftMs: previewTimeLeft(nextConfig),
    prepRemainingMs: prepTotalMs,
    prepTotalMs,
  };
}

function isValidDuration(value: number): value is TimedDuration {
  return (TIMED_DURATIONS as readonly number[]).includes(value);
}

function isValidPrep(value: number): value is PrepSeconds {
  return (PREP_OPTIONS as readonly number[]).includes(value);
}

function isValidDifficulty(value: number): value is Difficulty {
  return (DIFFICULTIES as readonly number[]).includes(value);
}

function dispatchCell(state: EngineState, value: number, env: EngineEnv): EngineState {
  if (state.phase !== 'running') return state;
  if (state.config.mode === 'timed' && state.timeLeftMs <= 0) return state;

  const clickSeq = state.clickSeq + 1;
  if (value !== state.expected) {
    return {
      ...state,
      clickSeq,
      errors: state.errors + 1,
      roundErrors: state.roundErrors + 1,
      lastClick: { value, correct: false, seq: clickSeq },
    };
  }

  const correctClicks = state.correctClicks + 1;
  const lastClick: LastClick = { value, correct: true, seq: clickSeq };
  const total = state.config.difficulty * state.config.difficulty;

  if (state.expected < total) {
    return {
      ...state,
      expected: state.expected + 1,
      correctClicks,
      clickSeq,
      lastClick,
    };
  }

  const completed: RoundRecord = { timeMs: state.roundTimeMs, errors: state.roundErrors };
  const roundRecords = [...state.roundRecords, completed];
  if (state.config.mode === 'chrono') {
    return finalize(
      {
        ...state,
        expected: total + 1,
        correctClicks,
        clickSeq,
        lastClick,
        roundRecords,
        totalActiveMs: state.totalActiveMs,
      },
      env.now(),
      state.roundTimeMs,
    );
  }

  const grid = generateGrid(state.config.difficulty, env.rng, state.grid);
  return {
    ...state,
    grid,
    expected: 1,
    roundRecords,
    roundTimeMs: 0,
    roundErrors: 0,
    correctClicks,
    clickSeq,
    lastClick,
  };
}

/**
 * Pure reducer. Returns the same state reference when an action is not valid
 * in the current phase (safe to call from event handlers).
 */
export function dispatch(state: EngineState, action: EngineAction, env: EngineEnv): EngineState {
  switch (action.type) {
    case 'START': {
      if (state.phase !== 'idle' && state.phase !== 'finished') return state;
      return startGroup(state, state.config, env, env.now());
    }
    case 'PAUSE': {
      if (state.phase !== 'running') return state;
      return { ...state, phase: 'paused', pausedFrom: 'running' };
    }
    case 'RESUME': {
      if (state.phase !== 'paused' || state.pausedFrom === null) return state;
      return { ...state, phase: state.pausedFrom, pausedFrom: null };
    }
    case 'RESTART': {
      if (state.phase === 'idle') return state;
      return startGroup(state, state.config, env, env.now());
    }
    case 'CANCEL': {
      const preparingOrFrozenPrep =
        state.phase === 'preparing' ||
        (state.phase === 'paused' && state.pausedFrom === 'preparing');
      if (!preparingOrFrozenPrep) return state;
      return resetToIdle(state, state.config, env.rng);
    }
    case 'END': {
      const active =
        state.phase === 'preparing' || state.phase === 'running' || state.phase === 'paused';
      if (!active) return state;
      // Timed sessions settle every completed round when ended early. Chrono
      // runs only count when the whole 1..N sequence is completed, so an early
      // end simply discards the in-progress attempt without a result.
      if (state.config.mode === 'timed' && state.roundRecords.length > 0) {
        return finalize(state, env.now(), state.totalActiveMs);
      }
      return resetToIdle(state, state.config, env.rng);
    }
    case 'RESET': {
      return resetToIdle(state, state.config, env.rng);
    }
    case 'HIDDEN': {
      if (state.phase === 'running' || state.phase === 'preparing') {
        return { ...state, phase: 'paused', pausedFrom: state.phase };
      }
      return state;
    }
    case 'CELL':
      return dispatchCell(state, action.value, env);
    case 'TICK': {
      const deltaMs = action.deltaMs;
      if (!Number.isFinite(deltaMs) || deltaMs <= 0) return state;
      if (state.phase === 'preparing') {
        const remaining = state.prepRemainingMs - deltaMs;
        if (remaining > 0) return { ...state, prepRemainingMs: remaining };
        const running: EngineState = {
          ...state,
          phase: 'running',
          prepRemainingMs: 0,
        };
        const overflow = -remaining;
        if (overflow <= 0) return running;
        return advanceRunning(running, overflow, env.now());
      }
      if (state.phase === 'running') return advanceRunning(state, deltaMs, env.now());
      return state;
    }
    case 'SET_DIFFICULTY': {
      if (!isValidDifficulty(action.difficulty)) return state;
      return patchConfig(state, { difficulty: action.difficulty }, env.rng);
    }
    case 'SET_MODE': {
      if (action.mode !== 'chrono' && action.mode !== 'timed') return state;
      return patchConfig(state, { mode: action.mode }, env.rng);
    }
    case 'SET_TIMED_DURATION': {
      if (!isValidDuration(action.timedDuration)) return state;
      return patchConfig(state, { timedDuration: action.timedDuration }, env.rng);
    }
    case 'SET_PREP_SECONDS': {
      if (!isValidPrep(action.prepSeconds)) return state;
      return patchConfig(state, { prepSeconds: action.prepSeconds }, env.rng);
    }
    default:
      return state;
  }
}
