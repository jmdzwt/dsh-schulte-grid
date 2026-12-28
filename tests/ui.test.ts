import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountSchulteGrid } from '../src/ui';
import { BACKUP_PREFIX, DATA_KEY, createDefaultData, toDateKey } from '../src/storage';
import type { Settings, StorageLike, StoredData } from '../src/storage';
import type { EngineEnv } from '../src/engine';

const BASE_TIME = new Date(2026, 11, 28, 10, 0, 0).getTime();
const TODAY = '2026-12-28';

class MemoryStorage implements StorageLike {
  private readonly entries = new Map<string, string>();
  failWrites = false;

  constructor(initial: Record<string, string> = {}) {
    for (const [key, value] of Object.entries(initial)) this.entries.set(key, value);
  }

  getItem(key: string): string | null {
    return this.entries.has(key) ? (this.entries.get(key) ?? null) : null;
  }

  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('QuotaExceededError');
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

  keys(): string[] {
    return Array.from(this.entries.keys());
  }
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cleanups: Array<() => void> = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(BASE_TIME);
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => 'visible',
  });
});

function setVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

function mountWith(
  storage: MemoryStorage,
  seed = 20261228,
): {
  container: HTMLDivElement;
  root: HTMLElement;
  env: EngineEnv;
  unmount: () => void;
} {
  const env: EngineEnv = { rng: seededRandom(seed), now: () => Date.now() };
  const container = document.createElement('div');
  document.body.append(container);
  const unmount = mountSchulteGrid(container, { storage, env });
  cleanups.push(() => {
    unmount();
    container.remove();
  });
  const root = container.querySelector<HTMLElement>('.schulte-grid');
  if (!root) throw new Error('UI did not mount');
  return { container, root, env, unmount };
}

function q<T extends Element = HTMLElement>(parent: ParentNode, selector: string): T {
  const el = parent.querySelector<T>(selector);
  if (!el) throw new Error(`Missing element: ${selector}`);
  return el;
}

function actions(root: HTMLElement): {
  primary: HTMLButtonElement;
  restart: HTMLButtonElement;
  cancel: HTMLButtonElement;
} {
  const buttons = root.querySelectorAll<HTMLButtonElement>('.sg-actions > button');
  const primary = buttons[0];
  const restart = buttons[1];
  const cancel = buttons[2];
  if (!primary || !restart || !cancel) throw new Error('Missing action buttons');
  return { primary, restart, cancel };
}

function cell(root: HTMLElement, value: number): HTMLButtonElement {
  return q<HTMLButtonElement>(root, `.sg-cell[data-value="${value}"]`);
}

function summaryValue(root: HTMLElement, label: string): string {
  const item = Array.from(root.querySelectorAll('.sg-summary__item')).find(
    (el) => el.querySelector('.sg-summary__label')?.textContent === label,
  );
  if (!item) throw new Error(`Missing summary item: ${label}`);
  return item.querySelector('.sg-summary__value')?.textContent ?? '';
}

function tileValue(root: HTMLElement, label: string): string {
  const item = Array.from(root.querySelectorAll('.sg-tile')).find(
    (el) => el.querySelector('.sg-tile__label')?.textContent === label,
  );
  if (!item) throw new Error(`Missing tile: ${label}`);
  return item.querySelector('.sg-tile__value')?.textContent ?? '';
}

function prepData(overrides: Partial<Settings> = {}): MemoryStorage {
  const data = createDefaultData({ difficulty: 3, prepSeconds: 0, ...overrides });
  return new MemoryStorage({ [DATA_KEY]: JSON.stringify(data) });
}

function savedData(storage: MemoryStorage): StoredData {
  const raw = storage.getItem(DATA_KEY);
  if (raw === null) throw new Error('No data saved');
  return JSON.parse(raw) as StoredData;
}

function finishChrono(root: HTMLElement, count = 9): void {
  for (let value = 1; value <= count; value += 1) cell(root, value).click();
}

describe('Schulte grid sidebar UI', () => {
  it('renders controls, accessible names, empty summaries and the 21-row best table', () => {
    const ui = mountWith(new MemoryStorage());
    const { root } = ui;

    expect(q(root, '.sg-title').textContent).toBe('舒尔特方格');
    expect(q<HTMLSelectElement>(root, 'select[aria-label="训练模式"]').value).toBe('chrono');
    expect(q<HTMLSelectElement>(root, 'select[aria-label="方格难度"]').value).toBe('5');
    expect(q(root, '.sg-meta').textContent).toContain('5×5');
    expect(root.querySelectorAll('button.sg-cell')).toHaveLength(25);
    expect(
      Array.from(root.querySelectorAll<HTMLButtonElement>('.sg-cell')).every((b) => b.disabled),
    ).toBe(true);
    expect(actions(root).primary.textContent).toBe('开始');
    expect(actions(root).restart.hidden).toBe(true);
    expect(actions(root).cancel.hidden).toBe(true);
    expect(q(root, '.sg-overlay').hidden).toBe(true);
    expect(q(root, '.sg-target strong').textContent).toBe('—');

    expect(summaryValue(root, '当前最佳')).toBe('暂无记录');
    expect(summaryValue(root, '今日进度')).toBe('0/3 组');
    expect(summaryValue(root, '连续打卡')).toBe('0 天');
    expect(tileValue(root, '今日完成')).toBe('0/3 组');
    expect(tileValue(root, '今日状态')).toBe('今日未打卡');
    expect(tileValue(root, '当前连续')).toBe('0 天');
    expect(tileValue(root, '最长连续')).toBe('0 天');
    expect(tileValue(root, '单日最多')).toBe('0 组');
    expect(tileValue(root, '总训练天数')).toBe('0 天');
    expect(tileValue(root, '总训练组数')).toBe('0 组');

    expect(root.querySelectorAll('.sg-table tbody tr')).toHaveLength(21);
    expect(root.querySelectorAll('.sg-recent li')).toHaveLength(0);
    expect(q(root, '.sg-panel .sg-empty').hidden).toBe(false);
    expect(q(root, '.sg-notice').hidden).toBe(true);
    expect(q(root, '.sg-overlay').getAttribute('aria-live')).toBe('polite');
    expect(q(root, '.sg-hint').getAttribute('role')).toBe('status');
    expect(q(root, '.sg-hint').getAttribute('aria-live')).toBe('polite');

    const buttons = Array.from(root.querySelectorAll('button'));
    expect(buttons.length).toBeGreaterThan(20);
    for (const button of buttons) {
      const name = (button.getAttribute('aria-label') ?? button.textContent ?? '').trim();
      expect(name.length).toBeGreaterThan(0);
    }
    for (const select of Array.from(root.querySelectorAll('select'))) {
      expect(select.getAttribute('aria-label')).toBeTruthy();
    }
  });

  it('runs a chrono session, records best/day/recent, and shows a new-record hint', () => {
    const storage = prepData();
    const ui = mountWith(storage);
    const { root } = ui;

    actions(root).primary.click();
    expect(actions(root).primary.textContent).toBe('暂停');
    expect(q(root, '.sg-board').hasAttribute('inert')).toBe(false);

    vi.advanceTimersByTime(2500);
    expect(q(root, '.sg-meta__timer strong').textContent).toBe('2.5 秒');
    finishChrono(root);

    expect(actions(root).primary.textContent).toBe('再来一组');
    expect(q(root, '.sg-status').textContent).toBe('完成！用时 2.50 秒，错误 0 次。');
    expect(q(root, '.sg-target strong').textContent).toBe('完成');
    expect(summaryValue(root, '当前最佳')).toBe('2.50 秒');
    expect(summaryValue(root, '今日进度')).toBe('1/3 组 · 已打卡');
    expect(tileValue(root, '今日完成')).toBe('1/3 组');
    expect(tileValue(root, '今日状态')).toBe('今日已打卡');
    expect(tileValue(root, '当前连续')).toBe('1 天');
    expect(tileValue(root, '最长连续')).toBe('1 天');
    expect(tileValue(root, '单日最多')).toBe('1 组');
    expect(tileValue(root, '总训练天数')).toBe('1 天');
    expect(tileValue(root, '总训练组数')).toBe('1 组');
    expect(q(root, '.sg-hint').textContent).toContain('新纪录');
    expect(root.querySelectorAll('.sg-recent li')).toHaveLength(1);
    expect(q(root, '.sg-recent li').textContent).toContain('2.50 秒');
    expect(q(root, '.sg-recent li').textContent).toContain('错误 0 次');
    expect(q(root, '.sg-table tbody').textContent).toContain('2.50 秒');
    expect(q(root, '.sg-cal__day[data-date="' + TODAY + '"] .sg-cal__count').textContent).toBe('1');

    const saved = savedData(storage);
    expect(saved.best['chrono:3']).toMatchObject({
      mode: 'chrono',
      timeMs: 2500,
    });
    expect(saved.recent['chrono:3']).toHaveLength(1);
    expect(saved.recent['chrono:3']?.[0]).toMatchObject({
      mode: 'chrono',
      totalTimeMs: 2500,
      errors: 0,
    });
    expect(saved.days[TODAY]?.groups).toBe(1);
    expect(saved.days[TODAY]?.best['chrono:3']).toMatchObject({
      mode: 'chrono',
      timeMs: 2500,
    });
  });

  it('counts wrong clicks, flashes the wrong cell, and stores errors', () => {
    const storage = prepData();
    const ui = mountWith(storage);
    const { root } = ui;

    actions(root).primary.click();
    vi.advanceTimersByTime(1000);
    const wrongButton = cell(root, 2);
    wrongButton.click();
    expect(wrongButton.classList.contains('sg-cell--wrong')).toBe(true);
    expect(q(root, '.sg-board').hasAttribute('inert')).toBe(false);

    vi.advanceTimersByTime(380);
    expect(wrongButton.classList.contains('sg-cell--wrong')).toBe(false);
    finishChrono(root);

    expect(q(root, '.sg-status').textContent).toBe('完成！用时 1.38 秒，错误 1 次。');
    const saved = savedData(storage);
    expect(saved.best['chrono:3']).toMatchObject({
      mode: 'chrono',
      timeMs: 1380,
    });
    expect(saved.recent['chrono:3']?.[0]?.errors).toBe(1);
    expect(saved.days[TODAY]?.groups).toBe(1);
  });

  it('supports prep countdown, cancel in prep only, pause/resume and restart without recording', () => {
    const storage = prepData({ prepSeconds: 3 });
    const ui = mountWith(storage);
    const { root } = ui;
    const { primary, restart, cancel } = actions(root);

    primary.click();
    expect(primary.textContent).toBe('取消');
    expect(q(root, '.sg-overlay').textContent).toBe('准备 3');
    expect(q(root, '.sg-overlay').hidden).toBe(false);
    expect(q(root, '.sg-board').hasAttribute('inert')).toBe(true);
    expect(
      Array.from(root.querySelectorAll<HTMLButtonElement>('.sg-cell')).every((b) => b.disabled),
    ).toBe(true);
    expect(restart.hidden).toBe(false);
    expect(cancel.hidden).toBe(true);

    vi.advanceTimersByTime(1000);
    expect(q(root, '.sg-overlay').textContent).toBe('准备 2');
    primary.click();
    expect(primary.textContent).toBe('开始');
    expect(q(root, '.sg-overlay').hidden).toBe(true);
    expect(savedData(storage).days[TODAY]).toBeUndefined();
    expect(savedData(storage).best['chrono:3']).toBeUndefined();

    primary.click();
    vi.advanceTimersByTime(3000);
    expect(primary.textContent).toBe('暂停');
    expect(q(root, '.sg-overlay').hidden).toBe(true);
    vi.advanceTimersByTime(2000);
    expect(q(root, '.sg-meta__timer strong').textContent).toBe('2.0 秒');

    primary.click();
    expect(primary.textContent).toBe('继续');
    expect(q(root, '.sg-overlay').textContent).toBe('已暂停');
    vi.advanceTimersByTime(5000);
    expect(q(root, '.sg-meta__timer strong').textContent).toBe('2.0 秒');
    primary.click();
    expect(primary.textContent).toBe('暂停');
    vi.advanceTimersByTime(1000);
    expect(q(root, '.sg-meta__timer strong').textContent).toBe('3.0 秒');

    restart.click();
    expect(primary.textContent).toBe('取消');
    expect(q(root, '.sg-overlay').textContent).toBe('准备 3');
    expect(savedData(storage).days[TODAY]).toBeUndefined();
    expect(savedData(storage).best['chrono:3']).toBeUndefined();
  });

  it('auto-pauses preparing and running sessions when the document becomes hidden', () => {
    const storage = prepData({ prepSeconds: 3 });
    const ui = mountWith(storage);
    const { root } = ui;
    const { primary } = actions(root);

    primary.click();
    vi.advanceTimersByTime(500);
    expect(q(root, '.sg-overlay').textContent).toBe('准备 3');
    setVisibility('hidden');
    expect(primary.textContent).toBe('继续');
    expect(q(root, '.sg-overlay').textContent).toBe('已暂停（准备剩 3 秒）');
    vi.advanceTimersByTime(1010);
    setVisibility('visible');
    expect(primary.textContent).toBe('继续');
    primary.click();
    expect(primary.textContent).toBe('取消');
    expect(q(root, '.sg-overlay').textContent).toBe('准备 3');
    vi.advanceTimersByTime(2000);
    expect(q(root, '.sg-overlay').textContent).toBe('准备 1');
    vi.advanceTimersByTime(600);
    expect(primary.textContent).toBe('暂停');

    vi.advanceTimersByTime(1000);
    expect(q(root, '.sg-meta__timer strong').textContent).toBe('1.1 秒');
    setVisibility('hidden');
    expect(primary.textContent).toBe('继续');
    expect(q(root, '.sg-overlay').textContent).toBe('已暂停');
    vi.advanceTimersByTime(5000);
    expect(q(root, '.sg-meta__timer strong').textContent).toBe('1.1 秒');
    setVisibility('visible');
    expect(primary.textContent).toBe('继续');
    primary.click();
    vi.advanceTimersByTime(1000);
    expect(primary.textContent).toBe('暂停');
    expect(q(root, '.sg-meta__timer strong').textContent).toBe('2.1 秒');
    expect(savedData(storage).days[TODAY]).toBeUndefined();
  });

  it('runs timed mode, stores rounds/accuracy, and keeps duration buckets separate', () => {
    const storage = prepData({ mode: 'timed', timedDuration: 30, prepSeconds: 0 });
    const ui = mountWith(storage);
    const { root } = ui;

    expect(q<HTMLSelectElement>(root, 'select[aria-label="倒计时时长"]').value).toBe('30');
    expect(q(root, '.sg-meta').textContent).toContain('倒计时 30 秒');
    expect(q(root, '.sg-meta__timer strong').textContent).toBe('30.0 秒');

    actions(root).primary.click();
    expect(actions(root).primary.textContent).toBe('暂停');
    vi.advanceTimersByTime(10000);
    finishChrono(root);
    expect(q(root, '.sg-status').textContent).toBe('已完成 1 轮，继续加油。');
    expect(q(root, '.sg-meta__timer strong').textContent).toBe('20.0 秒');

    cell(root, 2).click();
    vi.advanceTimersByTime(20000);
    expect(actions(root).primary.textContent).toBe('再来一组');
    expect(q(root, '.sg-status').textContent).toContain('时间到：1 轮，正确率 90%');
    expect(q(root, '.sg-status').textContent).toContain('平均每轮 10.00 秒');

    const saved = savedData(storage);
    expect(saved.best['timed:3:30']).toMatchObject({
      mode: 'timed',
      rounds: 1,
      accuracy: 0.9,
      averageRoundTimeMs: 10000,
    });
    expect(saved.recent['timed:3:30']).toHaveLength(1);
    expect(saved.days[TODAY]?.groups).toBe(1);
    expect(summaryValue(root, '当前最佳')).toBe('1 轮 · 正确率 90% · 平均每轮 10.00 秒');

    const durationSelect = q<HTMLSelectElement>(root, 'select[aria-label="倒计时时长"]');
    durationSelect.value = '60';
    durationSelect.dispatchEvent(new Event('change'));
    expect(actions(root).primary.textContent).toBe('开始');
    expect(q(root, '.sg-meta').textContent).toContain('倒计时 60 秒');
    expect(q(root, '.sg-meta__timer strong').textContent).toBe('1:00.0');
    expect(summaryValue(root, '当前最佳')).toBe('暂无记录');
    expect(root.querySelectorAll('.sg-recent li')).toHaveLength(0);
    expect(q(root, '.sg-recent + .sg-empty').hidden).toBe(false);

    durationSelect.value = '30';
    durationSelect.dispatchEvent(new Event('change'));
    expect(summaryValue(root, '当前最佳')).toBe('1 轮 · 正确率 90% · 平均每轮 10.00 秒');
    expect(root.querySelectorAll('.sg-recent li')).toHaveLength(1);
    expect(root.querySelector<HTMLElement>('.sg-caption')?.textContent).toContain('倒计时 30 秒');
  });

  it('records a zero-round timed session with dash accuracy', () => {
    const storage = prepData({ mode: 'timed', timedDuration: 15, prepSeconds: 0 });
    const ui = mountWith(storage);
    const { root } = ui;

    actions(root).primary.click();
    vi.advanceTimersByTime(15000);
    expect(q(root, '.sg-status').textContent).toBe('时间到：0 轮，正确率 —，平均每轮 —。');
    expect(summaryValue(root, '当前最佳')).toBe('0 轮 · 正确率 — · 平均每轮 —');
    expect(tileValue(root, '今日完成')).toBe('1/3 组');

    const saved = savedData(storage);
    expect(saved.best['timed:3:15']).toMatchObject({
      mode: 'timed',
      rounds: 0,
      accuracy: null,
      averageRoundTimeMs: null,
    });
    expect(saved.recent['timed:3:15']).toHaveLength(1);
    expect(saved.recent['timed:3:15']?.[0]).toMatchObject({
      mode: 'timed',
      rounds: 0,
      accuracy: null,
      averageRoundTimeMs: null,
    });
    expect(saved.days[TODAY]?.groups).toBe(1);
  });

  it('updates goal, heatmap, day details and manual makeup only for past dates when enabled', () => {
    const data = createDefaultData({
      dailyGoal: 5,
      manualMakeupEnabled: false,
      prepSeconds: 0,
    });
    data.days['2026-12-24'] = { groups: 3, manualGroups: 0, best: {} };
    data.days['2026-12-25'] = { groups: 5, manualGroups: 0, best: {} };
    data.days['2026-12-26'] = { groups: 1, manualGroups: 0, best: {} };
    data.days['2026-12-27'] = { groups: 2, manualGroups: 0, best: {} };
    const storage = new MemoryStorage({ [DATA_KEY]: JSON.stringify(data) });
    const ui = mountWith(storage);
    const { root } = ui;

    expect(tileValue(root, '总训练天数')).toBe('4 天');
    expect(tileValue(root, '总训练组数')).toBe('11 组');
    expect(tileValue(root, '单日最多')).toBe('5 组');
    expect(tileValue(root, '今日状态')).toBe('今日未打卡');
    expect(Array.from(q(root, '.sg-cal__day[data-date="2026-12-24"]').classList)).toContain(
      'sg-cal__day--3',
    );
    expect(Array.from(q(root, '.sg-cal__day[data-date="2026-12-25"]').classList)).toContain(
      'sg-cal__day--3',
    );
    expect(Array.from(q(root, '.sg-cal__day[data-date="2026-12-26"]').classList)).toContain(
      'sg-cal__day--1',
    );
    expect(Array.from(q(root, '.sg-cal__day[data-date="2026-12-27"]').classList)).toContain(
      'sg-cal__day--2',
    );
    expect(Array.from(q(root, '.sg-cal__day[data-date="' + TODAY + '"]').classList)).toContain(
      'sg-cal__day--0',
    );
    expect(q(root, '.sg-cal__day[data-date="2026-12-27"] .sg-cal__count').textContent).toBe('2');

    const goalSelect = q<HTMLSelectElement>(root, 'select[aria-label="每日目标组数"]');
    goalSelect.value = '3';
    goalSelect.dispatchEvent(new Event('change'));
    expect(tileValue(root, '今日完成')).toBe('0/3 组');
    expect(summaryValue(root, '今日进度')).toBe('0/3 组');
    expect(savedData(storage).settings.dailyGoal).toBe(3);

    q<HTMLButtonElement>(root, '.sg-cal__day[data-date="2026-12-27"]').click();
    expect(q(root, '.sg-day__title').textContent).toBe('2026-12-27');
    expect(q(root, '.sg-day__summary').textContent).toBe('完成 2 组');
    expect(root.querySelector('.sg-day button')).toBeNull();

    const checkbox = q<HTMLInputElement>(root, 'input[aria-label="允许手动补卡"]');
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    expect(savedData(storage).settings.manualMakeupEnabled).toBe(true);
    const makeupButton = q<HTMLButtonElement>(root, '.sg-day button');
    expect(makeupButton.textContent).toBe('+1 组（补卡）');
    makeupButton.click();
    expect(q(root, '.sg-day__summary').textContent).toBe('完成 3 组（含补卡 1 组）');
    expect(tileValue(root, '总训练组数')).toBe('12 组');
    expect(savedData(storage).days['2026-12-27']).toMatchObject({
      groups: 3,
      manualGroups: 1,
    });

    q<HTMLButtonElement>(root, '.sg-cal__day[data-date="' + TODAY + '"]').click();
    expect(q(root, '.sg-day__title').textContent).toBe(`${TODAY}（今天）`);
    expect(root.querySelector('.sg-day button')).toBeNull();

    q<HTMLButtonElement>(root, '.sg-cal__day[data-date="2026-12-27"]').click();
    expect(root.querySelector('.sg-day button')).not.toBeNull();
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    expect(savedData(storage).settings.manualMakeupEnabled).toBe(false);
    expect(root.querySelector('.sg-day button')).toBeNull();
  });

  it('navigates calendar months and returns to the current month', () => {
    const ui = mountWith(new MemoryStorage());
    const { root } = ui;

    expect(q(root, '.sg-cal__month').textContent).toBe('2026 年 12 月');
    expect(q(root, '.sg-day__title').textContent).toBe(`${TODAY}（今天）`);
    q<HTMLButtonElement>(root, 'button[aria-label="上一个月"]').click();
    expect(q(root, '.sg-cal__month').textContent).toBe('2026 年 11 月');
    expect(root.querySelectorAll('.sg-cal__day')).toHaveLength(30);
    expect(q(root, '.sg-day').textContent).toContain('点击某个日期查看当天组数与最佳成绩。');
    q<HTMLButtonElement>(root, 'button[aria-label="回到本月"]').click();
    expect(q(root, '.sg-cal__month').textContent).toBe('2026 年 12 月');
    expect(q(root, '.sg-day__title').textContent).toBe(`${TODAY}（今天）`);
    q<HTMLButtonElement>(root, 'button[aria-label="下一个月"]').click();
    expect(q(root, '.sg-cal__month').textContent).toBe('2027 年 1 月');
    expect(root.querySelectorAll('.sg-cal__day')).toHaveLength(31);
  });

  it('requires confirmation before clearing and resets UI and persisted defaults', () => {
    const data = createDefaultData();
    data.days[TODAY] = { groups: 2, manualGroups: 0, best: {} };
    const storage = new MemoryStorage({ [DATA_KEY]: JSON.stringify(data) });
    const ui = mountWith(storage);
    const { root } = ui;
    const clearBtn = q<HTMLButtonElement>(root, 'button[aria-label="清空全部训练数据"]');

    expect(tileValue(root, '今日完成')).toBe('2/3 组');
    clearBtn.click();
    expect(clearBtn.textContent).toBe('再次点击确认清空');
    expect(savedData(storage).days[TODAY]?.groups).toBe(2);
    vi.advanceTimersByTime(5001);
    expect(clearBtn.textContent).toBe('清空数据（需二次确认）');
    expect(savedData(storage).days[TODAY]?.groups).toBe(2);

    clearBtn.click();
    expect(clearBtn.textContent).toBe('再次点击确认清空');
    clearBtn.click();
    expect(clearBtn.textContent).toBe('清空数据（需二次确认）');
    expect(savedData(storage).days).toEqual({});
    expect(savedData(storage).best).toEqual({});
    expect(tileValue(root, '今日完成')).toBe('0/3 组');
    expect(tileValue(root, '今日状态')).toBe('今日未打卡');
    expect(summaryValue(root, '当前最佳')).toBe('暂无记录');
    expect(root.querySelectorAll('.sg-recent li')).toHaveLength(0);
    expect(actions(root).primary.textContent).toBe('开始');
    expect(q(root, '.sg-notice').hidden).toBe(true);
  });

  it('recovers from corrupt data with an alert and a backup key', () => {
    const storage = new MemoryStorage({ [DATA_KEY]: '{not-json' });
    const ui = mountWith(storage);
    const { root } = ui;
    const notice = q(root, '.sg-notice');

    expect(notice.hidden).toBe(false);
    expect(notice.getAttribute('role')).toBe('alert');
    expect(notice.textContent).toContain('本地数据读取失败');
    expect(notice.textContent).toContain('已备份原数据并恢复默认');
    expect(notice.textContent).toContain('schulte.v1.backup.');
    expect(storage.getItem(DATA_KEY)).not.toBe('{not-json');
    const backupKeys = storage.keys().filter((key) => key.startsWith(BACKUP_PREFIX));
    expect(backupKeys).toHaveLength(1);
    expect(storage.getItem(backupKeys[0] ?? '')).toBe('{not-json');
    expect(actions(root).primary.textContent).toBe('开始');
  });

  it('keeps in-memory changes and warns when saving fails', () => {
    const storage = new MemoryStorage({
      [DATA_KEY]: JSON.stringify(createDefaultData({ dailyGoal: 5 })),
    });
    const ui = mountWith(storage);
    const { root } = ui;

    storage.failWrites = true;
    const goalSelect = q<HTMLSelectElement>(root, 'select[aria-label="每日目标组数"]');
    goalSelect.value = '3';
    goalSelect.dispatchEvent(new Event('change'));
    expect(q(root, '.sg-notice').hidden).toBe(false);
    expect(q(root, '.sg-notice').textContent).toContain('本地保存失败');
    expect(summaryValue(root, '今日进度')).toBe('0/3 组');
    expect(savedData(storage).settings.dailyGoal).toBe(5);
  });

  it('exports JSON through a temporary download link and reports export failures', () => {
    const data = createDefaultData({ difficulty: 3, prepSeconds: 0 });
    data.days[TODAY] = { groups: 1, manualGroups: 0, best: {} };
    const storage = new MemoryStorage({ [DATA_KEY]: JSON.stringify(data) });
    const ui = mountWith(storage);
    const { root } = ui;

    const originalCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
    const originalRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:mock');
    const revokeObjectURL = vi.fn();
    const clickedAnchors: HTMLAnchorElement[] = [];
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickedAnchors.push(this);
    });
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });

    try {
      const exportBtn = q<HTMLButtonElement>(
        root,
        'button[aria-label="导出全部训练数据为 JSON 文件"]',
      );
      exportBtn.click();
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      const blob = createObjectURL.mock.calls[0]?.[0];
      expect(blob?.type).toBe('application/json');
      expect(blob?.size).toBeGreaterThan(0);
      expect(clickedAnchors).toHaveLength(1);
      const clickedAnchor = clickedAnchors[0];
      expect(clickedAnchor?.download).toBe(`schulte-grid-${TODAY}.json`);
      expect(clickedAnchor?.href).toContain('blob:mock');
      expect(document.body.querySelector('a[download]')).toBeNull();
      expect(revokeObjectURL).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1000);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock');

      Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: undefined });
      exportBtn.click();
      expect(q(root, '.sg-notice').textContent).toContain('导出失败');
    } finally {
      if (originalCreate) Object.defineProperty(URL, 'createObjectURL', originalCreate);
      else delete (URL as unknown as { createObjectURL?: unknown }).createObjectURL;
      if (originalRevoke) Object.defineProperty(URL, 'revokeObjectURL', originalRevoke);
      else delete (URL as unknown as { revokeObjectURL?: unknown }).revokeObjectURL;
    }
  });

  it('stops timers and removes its listeners after unmount', () => {
    const storage = prepData({ mode: 'timed', timedDuration: 15, prepSeconds: 0 });
    const ui = mountWith(storage);
    const { root, container, unmount } = ui;

    actions(root).primary.click();
    vi.advanceTimersByTime(1000);
    unmount();
    expect(container.childElementCount).toBe(0);
    vi.advanceTimersByTime(20000);
    setVisibility('hidden');
    setVisibility('visible');
    const saved = savedData(storage);
    expect(saved.recent['timed:3:15']).toEqual([]);
    expect(saved.best['timed:3:15']).toBeUndefined();
    expect(saved.days[TODAY]).toBeUndefined();
  });

  it('aborts an active timed session when its config changes without recording it', () => {
    const storage = prepData({ mode: 'timed', timedDuration: 30, prepSeconds: 0 });
    const ui = mountWith(storage);
    const { root } = ui;

    actions(root).primary.click();
    vi.advanceTimersByTime(5000);
    const difficultySelect = q<HTMLSelectElement>(root, 'select[aria-label="方格难度"]');
    difficultySelect.value = '5';
    difficultySelect.dispatchEvent(new Event('change'));
    expect(actions(root).primary.textContent).toBe('开始');
    expect(root.querySelectorAll('button.sg-cell')).toHaveLength(25);
    expect(savedData(storage).days[TODAY]).toBeUndefined();
    expect(savedData(storage).best['timed:3:30']).toBeUndefined();
    expect(savedData(storage).settings.difficulty).toBe(5);
    expect(toDateKey(BASE_TIME)).toBe(TODAY);
  });
});
