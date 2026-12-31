import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountSchulteGrid } from '../src/ui';
import {
  BACKUP_PREFIX,
  DATA_KEY,
  chronoKey,
  createDefaultData,
  timedKey,
  toDateKey,
} from '../src/storage';
import type { Settings, StorageLike, StoredData } from '../src/storage';
import type { EngineEnv } from '../src/engine';
import { PREFERENCES_KEY } from '../src/preferences';
import type { Preferences } from '../src/preferences';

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

describe('Training settings popover', () => {
  const rect = (left: number, top: number, width: number, height: number): DOMRect =>
    ({
      x: left,
      y: top,
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
      toJSON: () => ({}),
    }) as DOMRect;

  it('positions below the trigger in viewport coordinates and groups every control', () => {
    const { root } = mountWith(prepData({ prepSeconds: 0 }));
    const details = q<HTMLDetailsElement>(root, 'details.sg-more');
    const summary = q(root, 'details.sg-more > summary');
    const popup = q(root, '.sg-more__body');
    expect(popup.parentElement).toBe(root);
    expect(popup.hidden).toBe(true);
    expect(summary.getAttribute('aria-controls')).toBe('sg-training-settings');
    expect(summary.getAttribute('aria-expanded')).toBe('false');

    summary.getBoundingClientRect = () => rect(300, 120, 90, 38);
    root.getBoundingClientRect = () => rect(200, 40, 800, 700);
    summary.click();
    expect(details.open).toBe(true);
    expect(popup.hidden).toBe(false);
    expect(summary.getAttribute('aria-expanded')).toBe('true');
    expect(parseFloat(popup.style.left)).toBe(300);
    expect(parseFloat(popup.style.top)).toBe(166);
    expect(parseFloat(popup.style.maxHeight)).toBe(520);

    expect(
      Array.from(root.querySelectorAll('.sg-settings-group__title')).map((el) => el.textContent),
    ).toEqual(['基础', '干扰', '辅助', '无障碍']);
    const groupOf = (selector: string): string =>
      q(root, selector).closest('.sg-settings-group')?.querySelector('.sg-settings-group__title')
        ?.textContent ?? '';
    expect(groupOf('select[aria-label="开始前准备倒计时"]')).toBe('基础');
    expect(groupOf('select[aria-label="盘面模式"]')).toBe('基础');
    expect(groupOf('select[aria-label="分裂合并干扰"]')).toBe('干扰');
    expect(groupOf('select[aria-label="旋转模式"]')).toBe('干扰');
    expect(groupOf('input[aria-label="颜色干扰"]')).toBe('干扰');
    expect(groupOf('input[aria-label="显示下一个数字提示"]')).toBe('辅助');
    expect(groupOf('input[aria-label="已点击数字置灰"]')).toBe('辅助');
    expect(groupOf('input[aria-label="减少动态效果（关闭旋转）"]')).toBe('无障碍');

    const splitField = q<HTMLSelectElement>(root, 'select[aria-label="分裂合并干扰"]').closest(
      '.sg-field',
    ) as HTMLElement;
    const rotationField = q<HTMLSelectElement>(root, 'select[aria-label="旋转模式"]').closest(
      '.sg-field',
    ) as HTMLElement;
    expect(splitField.hidden).toBe(false);
    expect(rotationField.hidden).toBe(true);
    expect(root.querySelector('.sg-settings-grid > .sg-field--wide')).not.toBeNull();

    // Scroll inside the popup must not dismiss it; scrolling outside must.
    popup.dispatchEvent(new Event('scroll'));
    expect(details.open).toBe(true);
    q(root, 'select[aria-label="开始前准备倒计时"]').dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
    expect(details.open).toBe(true);
    q(root, '.sg-dashboard').dispatchEvent(new Event('scroll'));
    expect(details.open).toBe(false);
    expect(popup.hidden).toBe(true);

    summary.click();
    expect(details.open).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(details.open).toBe(false);
    expect(popup.hidden).toBe(true);
    expect(document.activeElement).toBe(summary);

    summary.click();
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(details.open).toBe(false);
    expect(popup.hidden).toBe(true);

    summary.click();
    window.dispatchEvent(new Event('resize'));
    expect(details.open).toBe(false);
    expect(popup.hidden).toBe(true);
  });

  it('caps the popup height to the space below the trigger in a short viewport', () => {
    const originalHeight = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 500 });
    try {
      const { root } = mountWith(prepData({ prepSeconds: 0 }));
      const summary = q(root, 'details.sg-more > summary');
      const popup = q(root, '.sg-more__body');
      summary.getBoundingClientRect = () => rect(80, 100, 90, 38);
      root.getBoundingClientRect = () => rect(32, 40, 256, 420);
      summary.click();
      // 500 - 146 - 8 = 346px available below the trigger.
      expect(parseFloat(popup.style.left)).toBe(80);
      expect(parseFloat(popup.style.top)).toBe(146);
      expect(parseFloat(popup.style.maxHeight)).toBe(346);
    } finally {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalHeight });
    }
  });

  it('keeps the popup viewable while locked and switches allowed controls with the pattern', () => {
    const { root } = mountWith(prepData({ prepSeconds: 0 }));
    const summary = q(root, 'details.sg-more > summary');
    const popup = q(root, '.sg-more__body');
    const lockNotice = q(root, '.sg-more__lock');
    const splitField = q(root, 'select[aria-label="分裂合并干扰"]').closest(
      '.sg-field',
    ) as HTMLElement;
    const rotationModeField = q(root, 'select[aria-label="旋转模式"]').closest(
      '.sg-field',
    ) as HTMLElement;
    const rotationSpeedField = q(root, 'select[aria-label="旋转速度"]').closest(
      '.sg-field',
    ) as HTMLElement;
    expect(lockNotice.hidden).toBe(true);

    actions(root).primary.click();
    summary.click();
    expect(popup.hidden).toBe(false);
    expect(lockNotice.hidden).toBe(false);
    expect(lockNotice.textContent).toContain('训练进行中');
    expect(q<HTMLSelectElement>(root, 'select[aria-label="盘面模式"]').disabled).toBe(true);
    expect(q<HTMLInputElement>(root, 'input[aria-label="颜色干扰"]').disabled).toBe(true);

    actions(root).end.click();
    expect(root.dataset.phase).toBe('idle');
    summary.click();
    expect(lockNotice.hidden).toBe(true);
    expect(splitField.hidden).toBe(false);
    expect(rotationModeField.hidden).toBe(true);
    expect(rotationSpeedField.hidden).toBe(true);

    const patternSelect = q<HTMLSelectElement>(root, 'select[aria-label="盘面模式"]');
    patternSelect.value = 'circle';
    patternSelect.dispatchEvent(new Event('change'));
    expect(rotationModeField.hidden).toBe(false);
    expect(rotationSpeedField.hidden).toBe(true);
    expect(splitField.hidden).toBe(true);
    const rotationModeSelect = q<HTMLSelectElement>(root, 'select[aria-label="旋转模式"]');
    rotationModeSelect.value = 'same';
    rotationModeSelect.dispatchEvent(new Event('change'));
    expect(rotationSpeedField.hidden).toBe(false);
    rotationModeSelect.value = 'off';
    rotationModeSelect.dispatchEvent(new Event('change'));
    expect(rotationModeField.hidden).toBe(false);
    expect(rotationSpeedField.hidden).toBe(true);
    expect(rotationModeField.classList.contains('sg-field--wide')).toBe(true);
  });

  it('moves focus into the settings popup, traps Tab, and restores focus on Escape', () => {
    const { root } = mountWith(prepData({ prepSeconds: 0 }));
    const summary = q<HTMLElement>(root, 'details.sg-more > summary');
    const popup = q<HTMLElement>(root, '.sg-more__body');
    const prepSelect = q<HTMLSelectElement>(root, 'select[aria-label="开始前准备倒计时"]');
    const lastFocusable = q<HTMLInputElement>(root, 'input[aria-label="减少动态效果（关闭旋转）"]');
    summary.focus();
    summary.click();
    expect(popup.hidden).toBe(false);
    expect(document.activeElement).toBe(prepSelect);

    prepSelect.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }),
    );
    expect(document.activeElement).toBe(lastFocusable);
    lastFocusable.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(prepSelect);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(popup.hidden).toBe(true);
    expect(document.activeElement).toBe(summary);

    actions(root).primary.click();
    summary.click();
    expect(popup.hidden).toBe(false);
    expect(document.activeElement).toBe(popup);
    const lockedTab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    document.dispatchEvent(lockedTab);
    expect(lockedTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(popup);
  });

  it('removes document listeners on unmount', () => {
    const ui = mountWith(prepData({ prepSeconds: 0 }));
    const summary = q(ui.root, 'details.sg-more > summary');
    summary.click();
    expect(ui.root.querySelector<HTMLElement>('.sg-more__body')?.hidden).toBe(false);
    ui.unmount();
    expect(() => {
      document.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      document.dispatchEvent(new Event('scroll'));
      window.dispatchEvent(new Event('resize'));
    }).not.toThrow();
    expect(ui.container.querySelector('.schulte-grid')).toBeNull();
  });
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

describe('Schulte Grid layout shell', () => {
  it('centers one card inside a full-width flex root and groups the HUD purposefully', () => {
    const storage = prepData({ difficulty: 5, prepSeconds: 0 });
    const { root, container } = mountWith(storage);
    const card = q(root, ':scope > .sg-card');
    expect(card).not.toBeNull();
    expect(card.querySelector(':scope > .sg-header')).not.toBeNull();
    expect(card.querySelector(':scope > .sg-summary')).not.toBeNull();
    expect(card.querySelector(':scope > .sg-layout')).not.toBeNull();
    expect(container.querySelector('.schulte-grid > .sg-card .sg-layout')).not.toBeNull();

    expect(q(root, '.sg-hud__top .sg-target strong').textContent).toBe('1');
    expect(q<HTMLElement>(root, '.sg-hud__top .sg-target strong').hidden).toBe(true);
    expect(q(root, '.sg-target > span').textContent).toBe('按 1→N 顺序点击');
    expect(q<HTMLInputElement>(root, 'input[aria-label="显示下一个数字提示"]').checked).toBe(false);
    expect(q<HTMLInputElement>(root, 'input[aria-label="已点击数字置灰"]').checked).toBe(false);
    expect(q(root, '.sg-hud__top .sg-hud__right .sg-meta__timer strong')).not.toBeNull();
    expect(q(root, '.sg-hud__right .sg-progress__text').textContent).toBe('0/25');
    expect(q(root, '.sg-hud > .sg-meta').textContent).toContain('5×5');
    expect(q(root, '.sg-hud > .sg-progress')).not.toBeNull();
    expect(q(root, '.sg-layout > .sg-main.left-panel')).not.toBeNull();
    expect(q(root, '.sg-layout > .sg-dashboard.right-panel')).not.toBeNull();
    expect(root.dataset.pattern).toBe('grid');
    expect(root.dataset.difficulty).toBe('5');

    const difficulty = q<HTMLSelectElement>(root, 'select[aria-label="方格难度"]');
    difficulty.value = '3';
    difficulty.dispatchEvent(new Event('change', { bubbles: true }));
    expect(root.dataset.difficulty).toBe('3');
    expect(root.querySelectorAll('button.sg-cell')).toHaveLength(9);
  });

  it('exposes polygon clip geometry for irregular and circle boards only', () => {
    const { root } = mountWith(prepData({ difficulty: 3, prepSeconds: 0 }));
    expect(cell(root, 1).style.getPropertyValue('--sg-cell-clip')).toBe('');
    const patternSelect = q<HTMLSelectElement>(root, 'select[aria-label="盘面模式"]');
    patternSelect.value = 'irregular';
    patternSelect.dispatchEvent(new Event('change'));
    expect(q(root, '.sg-cell').style.getPropertyValue('--sg-cell-clip')).toContain('polygon(');
    patternSelect.value = 'circle';
    patternSelect.dispatchEvent(new Event('change'));
    expect(q(root, '.sg-cell').style.getPropertyValue('--sg-cell-clip')).toContain('polygon(');
    expect(q(root, '.sg-layout > .sg-main')).not.toBeNull();
  });
});

function actions(root: HTMLElement): {
  primary: HTMLButtonElement;
  end: HTMLButtonElement;
  restart: HTMLButtonElement;
  cancel: HTMLButtonElement;
} {
  const buttons = root.querySelectorAll<HTMLButtonElement>('.sg-actions > button');
  const primary = buttons[0];
  const end = buttons[1];
  const restart = buttons[2];
  const cancel = buttons[3];
  if (!primary || !end || !restart || !cancel) throw new Error('Missing action buttons');
  return { primary, end, restart, cancel };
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
    expect(q(root, '.sg-target strong').textContent).toBe('1');

    expect(q(root, '.sg-layout > .sg-main .sg-train')).toBeTruthy();
    expect(q(root, '.sg-layout > .sg-dashboard')).toBeTruthy();
    expect(q(root, '.sg-dashboard details[aria-label="打卡统计"]').hasAttribute('open')).toBe(true);
    expect(q(root, '.sg-summary').querySelectorAll('.sg-summary__item')).toHaveLength(3);
    expect(q(root, '.sg-current-best__value').textContent).toBe('暂无记录');
    const allBest = q<HTMLDetailsElement>(root, '.sg-panel[aria-label="最佳记录"] details');
    expect(allBest.open).toBe(false);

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
    expect(q(root, '.sg-current-best__value').textContent).toBe('2.50 秒');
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
    expect(root.querySelector('.sg-day__makeup')).toBeNull();

    const checkbox = q<HTMLInputElement>(root, 'input[aria-label="允许手动补卡"]');
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    expect(savedData(storage).settings.manualMakeupEnabled).toBe(true);
    const makeupButton = q<HTMLButtonElement>(root, '.sg-day__makeup');
    expect(makeupButton.textContent).toBe('+1 组（补卡）');
    makeupButton.click();
    expect(q(root, '.sg-day__summary').textContent).toBe('完成 3 组');
    expect(q(root, '.sg-day__manual').textContent).toBe('含补卡 1 组');
    expect(tileValue(root, '总训练组数')).toBe('12 组');
    expect(savedData(storage).days['2026-12-27']).toMatchObject({
      groups: 3,
      manualGroups: 1,
    });

    q<HTMLButtonElement>(root, '.sg-cal__day[data-date="' + TODAY + '"]').click();
    expect(q(root, '.sg-day__title').textContent).toBe(`${TODAY}（今天）`);
    expect(root.querySelector('.sg-day__makeup')).toBeNull();

    q<HTMLButtonElement>(root, '.sg-cal__day[data-date="2026-12-27"]').click();
    expect(root.querySelector('.sg-day__makeup')).not.toBeNull();
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    expect(savedData(storage).settings.manualMakeupEnabled).toBe(false);
    expect(root.querySelector('.sg-day__makeup')).toBeNull();
  });

  it('shows only recorded modes for the selected day and links to all best records', () => {
    const data = createDefaultData({ prepSeconds: 0 });
    data.days[TODAY] = {
      groups: 4,
      manualGroups: 0,
      best: {
        [chronoKey(3)]: { mode: 'chrono', timeMs: 4670, achievedAt: BASE_TIME },
        [chronoKey(5)]: { mode: 'chrono', timeMs: 39840, achievedAt: BASE_TIME },
        [timedKey(5, 30)]: {
          mode: 'timed',
          rounds: 2,
          accuracy: 1,
          averageRoundTimeMs: 5510,
          achievedAt: BASE_TIME,
        },
      },
    };
    data.days['2026-12-27'] = { groups: 2, manualGroups: 0, best: {} };
    const ui = mountWith(new MemoryStorage({ [DATA_KEY]: JSON.stringify(data) }));
    const { root } = ui;
    const day = q(root, '.sg-day');

    expect(q(root, '.sg-day__title').textContent).toBe(`${TODAY}（今天）`);
    expect(q(root, '.sg-day__summary').textContent).toBe('完成 4 组');
    expect(q(root, '.sg-day__summary').getAttribute('aria-label')).toContain('当日总训练组数');
    expect(q(root, '.sg-day__heading').textContent).toBe('当日最佳');

    const groups = Array.from(root.querySelectorAll('.sg-day__group'));
    expect(groups).toHaveLength(2);
    const firstGroup = groups[0];
    const secondGroup = groups[1];
    if (!firstGroup || !secondGroup) throw new Error('Expected two recorded difficulty groups');
    expect(firstGroup.querySelector('.sg-day__difficulty')?.textContent).toBe('3×3');
    expect(
      Array.from(firstGroup.querySelectorAll('.sg-day__record')).map((item) => item.textContent),
    ).toEqual(['正计时 4.67 秒']);
    expect(secondGroup.querySelector('.sg-day__difficulty')?.textContent).toBe('5×5');
    const records = Array.from(secondGroup.querySelectorAll('.sg-day__record')).map(
      (item) => item.textContent ?? '',
    );
    expect(records).toHaveLength(2);
    expect(records[0]).toContain('正计时 39.84 秒');
    expect(records[1]).toContain('倒计时 30 秒：2 轮 · 正确率 100% · 平均 5.51 秒');
    expect(day.textContent).not.toContain('7×7');
    expect(day.textContent).not.toContain('—');
    expect(day.textContent).not.toContain('90 秒');

    q<HTMLButtonElement>(root, '.sg-cal__day[data-date="2026-12-27"]').click();
    expect(q(root, '.sg-day__summary').textContent).toBe('完成 2 组');
    expect(root.querySelectorAll('.sg-day__group')).toHaveLength(0);
    expect(q(root, '.sg-day__empty').textContent).toBe('当日暂无训练记录');

    q<HTMLButtonElement>(root, '.sg-cal__day[data-date="' + TODAY + '"]').click();
    const allBestDetails = q<HTMLDetailsElement>(root, '#sg-all-best');
    const allBestSummary = q<HTMLElement>(allBestDetails, 'summary');
    const scrollIntoView = vi.fn();
    Object.defineProperty(allBestSummary, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    });
    expect(allBestDetails.open).toBe(false);
    q<HTMLButtonElement>(root, '.sg-day__all-best').click();
    expect(allBestDetails.open).toBe(true);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
    expect(allBestSummary.textContent).toBe('全部最佳记录（21 项）');
    expect(allBestDetails.querySelectorAll('tbody tr')).toHaveLength(21);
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

  it('keeps corrupt data untouched when quarantine backup fails and blocks writes', () => {
    const storage = new MemoryStorage({ [DATA_KEY]: '{not-json' });
    storage.failWrites = true;
    const ui = mountWith(storage);
    const { root } = ui;
    const notice = q(root, '.sg-notice');

    expect(notice.hidden).toBe(false);
    expect(notice.textContent).toContain('本地数据读取失败');
    expect(notice.textContent).toContain('备份原数据失败');
    expect(notice.textContent).not.toContain('已备份原数据并恢复默认');
    expect(notice.textContent).toContain('已保留原数据且未写入默认数据');
    expect(notice.textContent).toContain('本地写入已暂停');
    expect(storage.getItem(DATA_KEY)).toBe('{not-json');
    expect(storage.keys().filter((key) => key.startsWith(BACKUP_PREFIX))).toHaveLength(0);

    const goalSelect = q<HTMLSelectElement>(root, 'select[aria-label="每日目标组数"]');
    goalSelect.value = '5';
    goalSelect.dispatchEvent(new Event('change'));
    expect(summaryValue(root, '今日进度')).toBe('0/5 组');
    expect(storage.getItem(DATA_KEY)).toBe('{not-json');

    storage.failWrites = false;
    const clearBtn = q<HTMLButtonElement>(root, 'button[aria-label="清空全部训练数据"]');
    clearBtn.click();
    clearBtn.click();
    expect(q(root, '.sg-notice').hidden).toBe(true);
    expect(savedData(storage).days).toEqual({});
    expect(JSON.parse(storage.getItem(DATA_KEY) ?? '{}')).toMatchObject({ schemaVersion: 1 });
  });

  it('mounts with safe defaults when localStorage is unavailable', () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
    expect(descriptor?.configurable).toBe(true);
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get: () => {
        throw new DOMException('storage denied', 'SecurityError');
      },
    });
    const container = document.createElement('div');
    document.body.append(container);
    const handle: { unmount?: () => void } = {};
    try {
      expect(() => {
        handle.unmount = mountSchulteGrid(container, {
          env: { rng: seededRandom(20261228), now: () => Date.now() },
        });
      }).not.toThrow();
      const root = q(container, '.schulte-grid');
      expect(q(root, '.sg-notice').textContent).toContain('本地存储不可用');
      expect(q(root, '.sg-notice').textContent).toContain('本地写入已暂停');
      expect(root.querySelectorAll('.sg-actions > button').length).toBeGreaterThan(3);
      const goalSelect = q<HTMLSelectElement>(root, 'select[aria-label="每日目标组数"]');
      expect(() => {
        goalSelect.value = '5';
        goalSelect.dispatchEvent(new Event('change'));
      }).not.toThrow();
      expect(summaryValue(root, '今日进度')).toBe('0/5 组');
    } finally {
      handle.unmount?.();
      container.remove();
      if (descriptor) Object.defineProperty(window, 'localStorage', descriptor);
    }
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

  it('revokes superseded export URLs immediately and pending URLs on unmount', () => {
    const storage = prepData();
    const ui = mountWith(storage);
    const { root, unmount } = ui;
    const originalCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
    const originalRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
    let next = 0;
    const createObjectURL = vi.fn(() => `blob:mock-${++next}`);
    const revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    try {
      const exportBtn = q<HTMLButtonElement>(
        root,
        'button[aria-label="导出全部训练数据为 JSON 文件"]',
      );
      exportBtn.click();
      exportBtn.click();
      expect(createObjectURL).toHaveBeenCalledTimes(2);
      expect(clickSpy).toHaveBeenCalledTimes(2);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-1');
      expect(revokeObjectURL).not.toHaveBeenCalledWith('blob:mock-2');
      unmount();
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-2');
      vi.advanceTimersByTime(1000);
      expect(revokeObjectURL).toHaveBeenCalledTimes(2);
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

  it('locks gameplay settings while a session is active without aborting it', () => {
    const storage = prepData({ mode: 'timed', timedDuration: 30, prepSeconds: 0 });
    const ui = mountWith(storage);
    const { root } = ui;

    actions(root).primary.click();
    expect(root.dataset.training).toBe('true');
    expect(actions(root).primary.textContent).toBe('暂停');
    vi.advanceTimersByTime(5000);
    const difficultySelect = q<HTMLSelectElement>(root, 'select[aria-label="方格难度"]');
    const modeSelect = q<HTMLSelectElement>(root, 'select[aria-label="训练模式"]');
    const durationSelect = q<HTMLSelectElement>(root, 'select[aria-label="倒计时时长"]');
    const prepSelect = q<HTMLSelectElement>(root, 'select[aria-label="开始前准备倒计时"]');
    const patternSelect = q<HTMLSelectElement>(root, 'select[aria-label="盘面模式"]');
    const rotationSelect = q<HTMLSelectElement>(root, 'select[aria-label="旋转速度"]');
    const colorCheckbox = q<HTMLInputElement>(root, 'input[aria-label="颜色干扰"]');
    const nextHintCheckbox = q<HTMLInputElement>(root, 'input[aria-label="显示下一个数字提示"]');
    const dimClickedCheckbox = q<HTMLInputElement>(root, 'input[aria-label="已点击数字置灰"]');
    const reduceCheckbox = q<HTMLInputElement>(
      root,
      'input[aria-label="减少动态效果（关闭旋转）"]',
    );
    for (const select of [
      difficultySelect,
      modeSelect,
      durationSelect,
      prepSelect,
      patternSelect,
      rotationSelect,
    ]) {
      expect(select.disabled, select.getAttribute('aria-label') ?? '').toBe(true);
    }
    expect(colorCheckbox.disabled).toBe(true);
    expect(nextHintCheckbox.disabled).toBe(true);
    expect(dimClickedCheckbox.disabled).toBe(true);
    expect(reduceCheckbox.disabled).toBe(true);
    for (const button of Array.from(root.querySelectorAll<HTMLButtonElement>('.sg-seg__btn'))) {
      expect(button.disabled).toBe(true);
    }

    difficultySelect.value = '5';
    difficultySelect.dispatchEvent(new Event('change'));
    modeSelect.value = 'chrono';
    modeSelect.dispatchEvent(new Event('change'));
    patternSelect.value = 'circle';
    patternSelect.dispatchEvent(new Event('change'));
    colorCheckbox.checked = true;
    colorCheckbox.dispatchEvent(new Event('change'));
    nextHintCheckbox.checked = true;
    nextHintCheckbox.dispatchEvent(new Event('change'));
    dimClickedCheckbox.checked = true;
    dimClickedCheckbox.dispatchEvent(new Event('change'));
    rotationSelect.value = 'fast';
    rotationSelect.dispatchEvent(new Event('change'));
    reduceCheckbox.checked = true;
    reduceCheckbox.dispatchEvent(new Event('change'));

    expect(actions(root).primary.textContent).toBe('暂停');
    expect(q(root, '.sg-target strong').textContent).toBe('1');
    expect(nextHintCheckbox.checked).toBe(false);
    expect(dimClickedCheckbox.checked).toBe(false);
    expect(root.querySelectorAll('button.sg-cell')).toHaveLength(9);
    expect(savedData(storage).settings.difficulty).toBe(3);
    expect(savedData(storage).settings.mode).toBe('timed');
    expect(storage.getItem(PREFERENCES_KEY)).toBeNull();
    expect(savedData(storage).days[TODAY]).toBeUndefined();
    expect(savedData(storage).best['timed:3:30']).toBeUndefined();
    expect(toDateKey(BASE_TIME)).toBe(TODAY);
  });

  for (const pattern of ['grid', 'irregular', 'circle'] as const) {
    it(`renders a usable ${pattern} board and saves a completed run`, () => {
      const storage = prepData({ difficulty: 3, prepSeconds: 0 });
      const ui = mountWith(storage);
      const { root } = ui;
      const patternSelect = q<HTMLSelectElement>(root, 'select[aria-label="盘面模式"]');
      patternSelect.value = pattern;
      patternSelect.dispatchEvent(new Event('change'));

      expect(root.dataset.pattern).toBe(pattern);
      expect(q(root, '.sg-board').classList.contains(`sg-board--${pattern}`)).toBe(true);
      const cells = Array.from(root.querySelectorAll<HTMLButtonElement>('button.sg-cell'));
      expect(cells).toHaveLength(9);
      expect(new Set(cells.map((button) => button.dataset.value)).size).toBe(9);
      if (pattern === 'circle') {
        expect(cells[0]?.dataset.circleCenter).toBe('true');
        expect(cells.slice(1).every((button) => button.dataset.circleCenter === undefined)).toBe(
          true,
        );
      } else {
        expect(cells.every((button) => button.dataset.circleCenter === undefined)).toBe(true);
      }
      for (const button of cells) {
        expect(button.querySelector('.sg-cell__value')?.textContent).toBe(button.dataset.value);
        if (pattern === 'grid') {
          expect(button.style.getPropertyValue('--sg-cell-clip')).toBe('');
          expect(button.style.clipPath).toBe('');
          expect(button.style.getPropertyValue('--sg-value-x')).toBe('');
        } else {
          expect(button.style.position).toBe('absolute');
          expect(button.style.getPropertyValue('--sg-cell-clip')).toMatch(/^polygon\(/);
          expect(button.style.clipPath).toBe('');
          expect(Number.parseFloat(button.style.getPropertyValue('--sg-value-x'))).toBeGreaterThan(
            0,
          );
          expect(Number.parseFloat(button.style.getPropertyValue('--sg-value-y'))).toBeGreaterThan(
            0,
          );
        }
      }

      actions(root).primary.click();
      expect(q(root, '.sg-target strong').textContent).toBe('1');
      finishChrono(root);
      expect(actions(root).primary.textContent).toBe('再来一组');
      expect(q(root, '.sg-overlay').hidden).toBe(false);
      expect(q(root, '.sg-overlay__title').textContent).toBe('完成！');
      expect(q(root, '.sg-progress').getAttribute('aria-valuenow')).toBe('9');
      expect(savedData(storage).best['chrono:3']).toBeDefined();
    });
  }

  it('restores cell focus after a timed round rebuilds the board without flashing it', () => {
    const storage = prepData({ mode: 'timed', timedDuration: 15, prepSeconds: 0, difficulty: 3 });
    const ui = mountWith(storage);
    const { root } = ui;
    actions(root).primary.click();

    for (let value = 1; value <= 8; value += 1) cell(root, value).click();
    const last = cell(root, 9);
    last.focus();
    last.click();

    const replacement = cell(root, 9);
    expect(replacement).not.toBe(last);
    expect(document.activeElement).toBe(replacement);
    expect(root.contains(document.activeElement)).toBe(true);
    expect(replacement.classList.contains('sg-cell--hit')).toBe(false);
    expect(q(root, '.sg-status').textContent).toContain('已完成 1 轮');
  });

  it('shows shape-specific settings, syncs presets, normalizes switches and persists preferences', () => {
    const storage = prepData({ difficulty: 5, prepSeconds: 0 });
    const originalData = savedData(storage);
    const ui = mountWith(storage);
    const { root } = ui;
    const patternSelect = q<HTMLSelectElement>(root, 'select[aria-label="盘面模式"]');
    const colorCheckbox = q<HTMLInputElement>(root, 'input[aria-label="颜色干扰"]');
    const rotationModeSelect = q<HTMLSelectElement>(root, 'select[aria-label="旋转模式"]');
    const rotationSelect = q<HTMLSelectElement>(root, 'select[aria-label="旋转速度"]');
    const splitMergeSelect = q<HTMLSelectElement>(root, 'select[aria-label="分裂合并干扰"]');
    const irregularMorphSelect = q<HTMLSelectElement>(
      root,
      'select[aria-label="动态形变/换位干扰"]',
    );
    const irregularSwapCheckbox = q<HTMLInputElement>(root, 'input[aria-label="同时换位剩余数字"]');
    const rotationModeField = rotationModeSelect.closest<HTMLElement>('.sg-field')!;
    const rotationSpeedField = rotationSelect.closest<HTMLElement>('.sg-field')!;
    const splitMergeField = splitMergeSelect.closest<HTMLElement>('.sg-field')!;
    const irregularMorphField = irregularMorphSelect.closest<HTMLElement>('.sg-field')!;
    const irregularSwapLabel = irregularSwapCheckbox.closest<HTMLElement>('.sg-check')!;
    const customLabel = q<HTMLElement>(root, '.sg-interference__custom');
    const reduceCheckbox = q<HTMLInputElement>(
      root,
      'input[aria-label="减少动态效果（关闭旋转）"]',
    );
    const levelButton = (level: string): HTMLButtonElement =>
      q<HTMLButtonElement>(root, `.sg-seg__btn[data-level="${level}"]`);
    const visibleRotationModes = (): string[] =>
      Array.from(rotationModeSelect.options).map((option) => option.value);

    expect(levelButton('none').getAttribute('aria-pressed')).toBe('true');
    expect(rotationModeField.hidden).toBe(true);
    expect(rotationSpeedField.hidden).toBe(true);
    expect(splitMergeField.hidden).toBe(false);
    expect(rotationModeSelect.disabled).toBe(true);
    expect(visibleRotationModes()).toEqual([]);
    expect(splitMergeSelect.value).toBe('off');
    expect(irregularMorphField.hidden).toBe(true);
    expect(irregularSwapLabel.hidden).toBe(true);

    levelButton('high').click();
    expect(patternSelect.value).toBe('grid');
    expect(colorCheckbox.checked).toBe(true);
    expect(splitMergeSelect.value).toBe('high');
    expect(root.dataset.splitMergeLevel).toBe('high');
    expect(levelButton('high').getAttribute('aria-pressed')).toBe('true');
    expect(customLabel.hidden).toBe(true);

    colorCheckbox.checked = false;
    colorCheckbox.dispatchEvent(new Event('change'));
    expect(splitMergeSelect.value).toBe('high');
    expect(customLabel.hidden).toBe(false);
    splitMergeSelect.value = 'off';
    splitMergeSelect.dispatchEvent(new Event('change'));
    expect(levelButton('none').getAttribute('aria-pressed')).toBe('true');
    colorCheckbox.checked = true;
    colorCheckbox.dispatchEvent(new Event('change'));
    expect(levelButton('low').getAttribute('aria-pressed')).toBe('true');
    splitMergeSelect.value = 'low';
    splitMergeSelect.dispatchEvent(new Event('change'));
    expect(customLabel.hidden).toBe(false);

    patternSelect.value = 'irregular';
    patternSelect.dispatchEvent(new Event('change'));
    expect(splitMergeField.hidden).toBe(true);
    expect(splitMergeSelect.value).toBe('off');
    expect(rotationModeField.hidden).toBe(true);
    expect(visibleRotationModes()).toEqual([]);
    expect(rotationSpeedField.hidden).toBe(true);
    expect(irregularMorphField.hidden).toBe(false);
    expect(irregularMorphSelect.value).toBe('off');
    expect(irregularSwapLabel.hidden).toBe(true);
    expect(customLabel.hidden).toBe(false);
    irregularMorphSelect.value = 'low';
    irregularMorphSelect.dispatchEvent(new Event('change'));
    expect(irregularSwapLabel.hidden).toBe(false);
    expect(levelButton('low').getAttribute('aria-pressed')).toBe('true');
    irregularMorphSelect.value = 'medium';
    irregularMorphSelect.dispatchEvent(new Event('change'));
    expect(levelButton('medium').getAttribute('aria-pressed')).toBe('true');
    irregularSwapCheckbox.checked = false;
    irregularSwapCheckbox.dispatchEvent(new Event('change'));
    expect(customLabel.hidden).toBe(false);
    expect(JSON.parse(storage.getItem(PREFERENCES_KEY) ?? 'null')).toMatchObject({
      irregularMorphLevel: 'medium',
      irregularMorphSwap: false,
    });
    irregularSwapCheckbox.checked = true;
    irregularSwapCheckbox.dispatchEvent(new Event('change'));
    irregularMorphSelect.value = 'high';
    irregularMorphSelect.dispatchEvent(new Event('change'));
    expect(levelButton('high').getAttribute('aria-pressed')).toBe('true');
    colorCheckbox.checked = false;
    colorCheckbox.dispatchEvent(new Event('change'));
    expect(customLabel.hidden).toBe(false);
    colorCheckbox.checked = true;
    colorCheckbox.dispatchEvent(new Event('change'));
    expect(levelButton('high').getAttribute('aria-pressed')).toBe('true');

    patternSelect.value = 'circle';
    patternSelect.dispatchEvent(new Event('change'));
    expect(splitMergeField.hidden).toBe(true);
    expect(irregularMorphField.hidden).toBe(true);
    expect(irregularSwapLabel.hidden).toBe(true);
    expect(irregularMorphSelect.value).toBe('off');
    expect(visibleRotationModes()).toEqual(['off', 'same', 'reverse']);
    expect(rotationModeSelect.value).toBe('off');
    expect(rotationSpeedField.hidden).toBe(true);
    expect(levelButton('low').getAttribute('aria-pressed')).toBe('true');
    rotationModeSelect.value = 'same';
    rotationModeSelect.dispatchEvent(new Event('change'));
    expect(rotationSelect.value).toBe('slow');
    expect(rotationSpeedField.hidden).toBe(false);
    expect(levelButton('medium').getAttribute('aria-pressed')).toBe('true');
    rotationModeSelect.value = 'reverse';
    rotationModeSelect.dispatchEvent(new Event('change'));
    expect(customLabel.hidden).toBe(false);
    rotationSelect.value = 'fast';
    rotationSelect.dispatchEvent(new Event('change'));
    expect(levelButton('high').getAttribute('aria-pressed')).toBe('true');
    rotationSelect.value = 'off';
    rotationSelect.dispatchEvent(new Event('change'));
    expect(rotationModeSelect.value).toBe('off');
    expect(rotationSpeedField.hidden).toBe(true);
    expect(levelButton('low').getAttribute('aria-pressed')).toBe('true');

    rotationModeSelect.value = 'reverse';
    rotationModeSelect.dispatchEvent(new Event('change'));
    rotationSelect.value = 'fast';
    rotationSelect.dispatchEvent(new Event('change'));
    expect(levelButton('high').getAttribute('aria-pressed')).toBe('true');
    reduceCheckbox.checked = true;
    reduceCheckbox.dispatchEvent(new Event('change'));
    expect(root.dataset.reduceMotion).toBe('true');
    expect(rotationModeSelect.disabled).toBe(true);
    expect(rotationModeSelect.value).toBe('off');
    expect(rotationSelect.disabled).toBe(true);
    expect(rotationSelect.value).toBe('off');
    expect(rotationSpeedField.hidden).toBe(true);
    expect(levelButton('low').getAttribute('aria-pressed')).toBe('true');
    expect(JSON.parse(storage.getItem(PREFERENCES_KEY) ?? 'null')).toMatchObject({
      pattern: 'circle',
      colorInterference: true,
      rotationMode: 'reverse',
      rotationSpeed: 'fast',
      splitMergeLevel: 'off',
      irregularMorphLevel: 'off',
      irregularMorphSwap: true,
      reduceMotion: true,
    });
    reduceCheckbox.checked = false;
    reduceCheckbox.dispatchEvent(new Event('change'));
    expect(rotationModeSelect.value).toBe('reverse');
    expect(rotationSelect.value).toBe('fast');
    expect(levelButton('high').getAttribute('aria-pressed')).toBe('true');

    const savedPreferences = JSON.parse(storage.getItem(PREFERENCES_KEY) ?? 'null') as Preferences;
    expect(savedPreferences).toEqual({
      pattern: 'circle',
      colorInterference: true,
      rotationSpeed: 'fast',
      rotationMode: 'reverse',
      splitMergeLevel: 'off',
      irregularMorphLevel: 'off',
      irregularMorphSwap: true,
      reduceMotion: false,
      showNextHint: false,
      dimClicked: false,
    });
    expect(savedData(storage)).toEqual(originalData);

    ui.unmount();
    ui.container.remove();
    const remounted = mountWith(storage);
    const root2 = remounted.root;
    expect(q<HTMLSelectElement>(root2, 'select[aria-label="盘面模式"]').value).toBe('circle');
    expect(q<HTMLSelectElement>(root2, 'select[aria-label="旋转模式"]').value).toBe('reverse');
    expect(q<HTMLSelectElement>(root2, 'select[aria-label="旋转速度"]').value).toBe('fast');
    expect(q(root2, '.sg-board').classList.contains('sg-board--circle')).toBe(true);
  });

  it('keeps training aids off by default, gives transient feedback, and persists opt-in settings', () => {
    const storage = prepData({ difficulty: 3, prepSeconds: 0 });
    const ui = mountWith(storage);
    const { root } = ui;
    const nextHint = q<HTMLInputElement>(root, 'input[aria-label="显示下一个数字提示"]');
    const dimClicked = q<HTMLInputElement>(root, 'input[aria-label="已点击数字置灰"]');
    const targetLabel = (): HTMLElement => q(root, '.sg-target > span');
    const targetValue = (): HTMLElement => q<HTMLElement>(root, '.sg-target strong');
    const resetBtn = q<HTMLButtonElement>(root, '.sg-topbar > .sg-reset');

    expect(nextHint.closest('.sg-more__body')).not.toBeNull();
    expect(dimClicked.closest('.sg-more__body')).not.toBeNull();
    expect(nextHint.checked).toBe(false);
    expect(dimClicked.checked).toBe(false);
    expect(targetLabel().textContent).toBe('按 1→N 顺序点击');
    expect(targetValue().hidden).toBe(true);

    actions(root).primary.click();
    expect(root.dataset.training).toBe('true');
    expect(nextHint.disabled).toBe(true);
    expect(dimClicked.disabled).toBe(true);

    cell(root, 1).click();
    expect(q(root, '.sg-progress').getAttribute('aria-valuenow')).toBe('1');
    expect(targetLabel().textContent).toBe('已找到 1/9');
    expect(targetValue().hidden).toBe(true);
    expect(cell(root, 1).classList.contains('sg-cell--done')).toBe(false);
    expect(cell(root, 1).classList.contains('sg-cell--hit')).toBe(true);
    vi.advanceTimersByTime(179);
    expect(cell(root, 1).classList.contains('sg-cell--hit')).toBe(true);
    vi.advanceTimersByTime(1);
    expect(cell(root, 1).classList.contains('sg-cell--hit')).toBe(false);
    expect(cell(root, 1).classList.contains('sg-cell--done')).toBe(false);

    // Re-clicking an already-found cell is treated as a mistake and never advances progress.
    cell(root, 1).click();
    expect(q(root, '.sg-progress').getAttribute('aria-valuenow')).toBe('1');
    expect(cell(root, 1).classList.contains('sg-cell--wrong')).toBe(true);
    vi.advanceTimersByTime(380);
    expect(cell(root, 1).classList.contains('sg-cell--wrong')).toBe(false);
    expect(cell(root, 1).classList.contains('sg-cell--done')).toBe(false);

    cell(root, 2).click();
    expect(q(root, '.sg-progress').getAttribute('aria-valuenow')).toBe('2');
    expect(targetLabel().textContent).toBe('已找到 2/9');
    for (let value = 3; value <= 9; value += 1) cell(root, value).click();
    expect(root.dataset.phase).toBe('finished');
    expect(savedData(storage).best['chrono:3']).toBeDefined();

    // Finishing unlocks the settings; the next idle board reflects the aids immediately.
    expect(nextHint.disabled).toBe(false);
    resetBtn.click();
    expect(root.dataset.phase).toBe('idle');
    nextHint.checked = true;
    nextHint.dispatchEvent(new Event('change'));
    expect(root.dataset.showNextHint).toBe('true');
    expect(targetValue().hidden).toBe(false);
    expect(targetLabel().textContent).toBe('下一个数字');
    expect(targetValue().textContent).toBe('1');

    dimClicked.checked = true;
    dimClicked.dispatchEvent(new Event('change'));
    expect(root.dataset.dimClicked).toBe('true');
    expect(JSON.parse(storage.getItem(PREFERENCES_KEY) ?? 'null')).toMatchObject({
      showNextHint: true,
      dimClicked: true,
    });

    // Resetting the board keeps both persisted settings.
    resetBtn.click();
    expect(root.dataset.phase).toBe('idle');
    expect(nextHint.checked).toBe(true);
    expect(dimClicked.checked).toBe(true);
    expect(JSON.parse(storage.getItem(PREFERENCES_KEY) ?? 'null')).toMatchObject({
      showNextHint: true,
      dimClicked: true,
    });

    ui.unmount();
    ui.container.remove();
    const remounted = mountWith(storage);
    const root2 = remounted.root;
    expect(q<HTMLInputElement>(root2, 'input[aria-label="显示下一个数字提示"]').checked).toBe(true);
    expect(q<HTMLInputElement>(root2, 'input[aria-label="已点击数字置灰"]').checked).toBe(true);
    expect(q<HTMLElement>(root2, '.sg-target strong').hidden).toBe(false);
    expect(q(root2, '.sg-target > span').textContent).toBe('下一个数字');
    expect(root2.dataset.showNextHint).toBe('true');
    expect(root2.dataset.dimClicked).toBe('true');

    actions(root2).primary.click();
    cell(root2, 1).click();
    expect(cell(root2, 1).classList.contains('sg-cell--done')).toBe(true);
    expect(cell(root2, 1).classList.contains('sg-cell--hit')).toBe(false);
    expect(q<HTMLElement>(root2, '.sg-target strong').textContent).toBe('2');
    expect(q<HTMLElement>(root2, '.sg-target strong').hidden).toBe(false);
  });

  it('does not highlight the next target with color interference when the hint is off', () => {
    const storage = prepData({ difficulty: 3, prepSeconds: 0 });
    storage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({
        pattern: 'grid',
        colorInterference: true,
        rotationSpeed: 'off',
        reduceMotion: false,
        showNextHint: false,
        dimClicked: false,
      }),
    );
    const { root } = mountWith(storage);
    const nextHint = q<HTMLInputElement>(root, 'input[aria-label="显示下一个数字提示"]');
    expect(nextHint.checked).toBe(false);

    actions(root).primary.click();
    expect(root.dataset.phase).toBe('running');
    expect(root.querySelectorAll('.sg-cell--target')).toHaveLength(0);
    expect(cell(root, 1).classList.contains('sg-cell--target')).toBe(false);
    expect(cell(root, 1).getAttribute('aria-label')).toBe('数字 1');
    expect(q(root, '.sg-target > span').textContent).toBe('按 1→N 顺序点击');
    expect(q<HTMLElement>(root, '.sg-target strong').hidden).toBe(true);
    // Color interference still accents a non-target-dependent subset of numbers.
    expect(cell(root, 4).classList.contains('sg-cell--accent')).toBe(true);
    expect(cell(root, 8).classList.contains('sg-cell--accent')).toBe(true);

    // Clicking the actual target must not reveal the next one while the hint stays off.
    cell(root, 1).click();
    expect(root.querySelectorAll('.sg-cell--target')).toHaveLength(0);
    expect(q(root, '.sg-target > span').textContent).toBe('已找到 1/9');

    // Enabling the hint explicitly restores target highlighting.
    const resetBtn = q<HTMLButtonElement>(root, '.sg-topbar > .sg-reset');
    resetBtn.click();
    resetBtn.click();
    expect(root.dataset.phase).toBe('idle');
    nextHint.checked = true;
    nextHint.dispatchEvent(new Event('change'));
    actions(root).primary.click();
    expect(cell(root, 1).classList.contains('sg-cell--target')).toBe(true);
    expect(root.querySelectorAll('.sg-cell--target')).toHaveLength(1);
    expect(q(root, '.sg-target > span').textContent).toBe('下一个数字');
    expect(q<HTMLElement>(root, '.sg-target strong').hidden).toBe(false);
  });

  it('clears history without resetting persisted training aid preferences', () => {
    const data = createDefaultData();
    data.days[TODAY] = { groups: 2, manualGroups: 0, best: {} };
    const storage = new MemoryStorage({
      [DATA_KEY]: JSON.stringify(data),
      [PREFERENCES_KEY]: JSON.stringify({
        pattern: 'grid',
        colorInterference: false,
        rotationSpeed: 'off',
        reduceMotion: false,
        showNextHint: true,
        dimClicked: true,
      }),
    });
    const { root } = mountWith(storage);
    const clearBtn = q<HTMLButtonElement>(root, 'button[aria-label="清空全部训练数据"]');

    expect(q<HTMLInputElement>(root, 'input[aria-label="显示下一个数字提示"]').checked).toBe(true);
    expect(q<HTMLInputElement>(root, 'input[aria-label="已点击数字置灰"]').checked).toBe(true);
    expect(savedData(storage).days[TODAY]?.groups).toBe(2);

    clearBtn.click();
    clearBtn.click();
    expect(savedData(storage).days).toEqual({});
    expect(savedData(storage).best).toEqual({});
    expect(JSON.parse(storage.getItem(PREFERENCES_KEY) ?? 'null')).toMatchObject({
      showNextHint: true,
      dimClicked: true,
    });
    expect(q<HTMLInputElement>(root, 'input[aria-label="显示下一个数字提示"]').checked).toBe(true);
    expect(q<HTMLInputElement>(root, 'input[aria-label="已点击数字置灰"]').checked).toBe(true);
    expect(q(root, '.sg-target > span').textContent).toBe('下一个数字');
    expect(q(root, '.sg-target strong').textContent).toBe('1');
  });

  it('resets the current board from the control row without touching history', () => {
    const storage = prepData({ prepSeconds: 0 });
    const ui = mountWith(storage);
    const { root } = ui;
    const resetBtn = q<HTMLButtonElement>(root, '.sg-topbar > .sg-reset');
    expect(resetBtn.textContent).toBe('重置');
    expect(root.querySelectorAll('.sg-topbar > .sg-reset')).toHaveLength(1);

    actions(root).primary.click();
    vi.advanceTimersByTime(1000);
    finishChrono(root);
    expect(savedData(storage).best['chrono:3']).toBeDefined();
    const historyBefore = savedData(storage);
    const orderBefore = Array.from(root.querySelectorAll<HTMLButtonElement>('button.sg-cell'))
      .map((button) => button.dataset.value)
      .join(',');

    resetBtn.click();
    expect(root.dataset.phase).toBe('idle');
    expect(actions(root).primary.textContent).toBe('开始');
    expect(q(root, '.sg-target strong').textContent).toBe('1');
    expect(q(root, '.sg-meta__timer strong').textContent).toBe('0.0 秒');
    const orderAfter = Array.from(root.querySelectorAll<HTMLButtonElement>('button.sg-cell'))
      .map((button) => button.dataset.value)
      .join(',');
    expect(orderAfter).not.toBe(orderBefore);
    expect(savedData(storage)).toEqual(historyBefore);
    expect(summaryValue(root, '当前最佳')).toBe('1.00 秒');

    // Resetting another completed board still keeps every historical record.
    resetBtn.click();
    expect(savedData(storage)).toEqual(historyBefore);
    expect(savedData(storage).recent['chrono:3']).toHaveLength(1);
    expect(savedData(storage).days[TODAY]?.groups).toBe(1);
  });

  it('pauses and asks for confirmation when reset is clicked during a session', () => {
    const storage = prepData({ difficulty: 3, prepSeconds: 0 });
    const ui = mountWith(storage);
    const { root } = ui;
    const resetBtn = q<HTMLButtonElement>(root, '.sg-topbar > .sg-reset');

    actions(root).primary.click();
    vi.advanceTimersByTime(2000);
    cell(root, 1).click();
    expect(q(root, '.sg-target strong').textContent).toBe('2');
    const orderBefore = Array.from(root.querySelectorAll<HTMLButtonElement>('button.sg-cell'))
      .map((button) => button.dataset.value)
      .join(',');

    resetBtn.click();
    expect(resetBtn.textContent).toBe('确认重置');
    expect(root.dataset.phase).toBe('paused');
    expect(actions(root).primary.textContent).toBe('继续');
    expect(q(root, '.sg-overlay').textContent).toContain('已暂停');
    expect(q(root, '.sg-target strong').textContent).toBe('2');
    vi.advanceTimersByTime(3000);
    expect(q(root, '.sg-meta__timer strong').textContent).toBe('2.0 秒');
    expect(savedData(storage).best['chrono:3']).toBeUndefined();

    resetBtn.click();
    expect(root.dataset.phase).toBe('idle');
    expect(resetBtn.textContent).toBe('重置');
    expect(q(root, '.sg-target strong').textContent).toBe('1');
    expect(q(root, '.sg-meta__timer strong').textContent).toBe('0.0 秒');
    expect(actions(root).primary.textContent).toBe('开始');
    const orderAfter = Array.from(root.querySelectorAll<HTMLButtonElement>('button.sg-cell'))
      .map((button) => button.dataset.value)
      .join(',');
    expect(orderAfter).not.toBe(orderBefore);
    expect(savedData(storage).best['chrono:3']).toBeUndefined();
    expect(savedData(storage).recent['chrono:3']).toEqual([]);
    expect(savedData(storage).days[TODAY]).toBeUndefined();
  });

  it('preserves dashboard scroll position when drawers expand or collapse near the bottom', () => {
    const storage = prepData({ difficulty: 3, prepSeconds: 0 });
    const { root } = mountWith(storage);
    const dashboard = q(root, '.sg-dashboard');
    const detailsByLabel = (label: string): HTMLDetailsElement => {
      const details = Array.from(
        root.querySelectorAll<HTMLDetailsElement>('.sg-dashboard details'),
      ).find((item) => item.querySelector('summary')?.textContent === label);
      if (!details) throw new Error(`Missing details: ${label}`);
      return details;
    };
    const calendar = detailsByLabel('月历热力图与打卡');
    const settings = detailsByLabel('设置与数据');
    const allBest = detailsByLabel('全部最佳记录（21 项）');
    const setMetrics = (scrollHeight: number, clientHeight: number): void => {
      Object.defineProperty(dashboard, 'scrollHeight', { configurable: true, value: scrollHeight });
      Object.defineProperty(dashboard, 'clientHeight', { configurable: true, value: clientHeight });
    };
    const rect = (left: number, top: number, width: number, height: number): DOMRect =>
      ({
        x: left,
        y: top,
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
        toJSON: () => ({}),
      }) as DOMRect;
    setMetrics(1400, 400);
    dashboard.getBoundingClientRect = () => rect(0, 0, 360, 400);

    // Expanding while scrolled to the bottom keeps scrollTop instead of jumping to zero.
    dashboard.scrollTop = 1000;
    calendar.querySelector('summary')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    calendar.open = true;
    calendar.dispatchEvent(new Event('toggle'));
    expect(dashboard.scrollTop).toBe(1000);

    // Collapsing at the bottom clamps only to the new bottom, still never to the top.
    setMetrics(1000, 400);
    settings.scrollTop = 0;
    dashboard.scrollTop = 600;
    settings.querySelector('summary')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    settings.open = false;
    setMetrics(800, 400);
    settings.dispatchEvent(new Event('toggle'));
    expect(dashboard.scrollTop).toBe(400);

    // A summary that would be scrolled above the viewport gets minimal scroll adjustment.
    setMetrics(1200, 400);
    dashboard.scrollTop = 300;
    const summary = calendar.querySelector('summary')!;
    summary.getBoundingClientRect = () => rect(0, -40, 320, 30);
    summary.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    calendar.open = false;
    calendar.dispatchEvent(new Event('toggle'));
    expect(dashboard.scrollTop).toBe(260);

    // The all-best drawer also stays put when opened from its own summary.
    summary.getBoundingClientRect = () => rect(0, 80, 320, 30);
    dashboard.scrollTop = 240;
    allBest.querySelector('summary')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    allBest.open = true;
    allBest.dispatchEvent(new Event('toggle'));
    expect(dashboard.scrollTop).toBe(240);
  });

  it('reorganises grid blocks on the selected click cadence while pinning the clicked block', () => {
    const storage = prepData({ difficulty: 5, prepSeconds: 0 });
    storage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({
        pattern: 'grid',
        colorInterference: true,
        rotationSpeed: 'off',
        rotationMode: 'off',
        splitMergeLevel: 'high',
        reduceMotion: false,
        showNextHint: false,
        dimClicked: false,
      }),
    );
    const ui = mountWith(storage);
    const { root } = ui;
    const blockShapes = (): string[] =>
      Array.from(root.querySelectorAll<HTMLElement>('.sg-block')).map(
        (block) => `${block.style.gridColumn}|${block.style.gridRow}`,
      );
    const cellsInBlock = (value: number): string => {
      const blockIndex = cell(root, value).dataset.blockIndex;
      expect(blockIndex).toBeDefined();
      return Array.from(root.querySelectorAll<HTMLButtonElement>('button.sg-cell'))
        .filter((button) => button.dataset.blockIndex === blockIndex)
        .map((button) => button.dataset.value)
        .sort((a, b) => Number(a) - Number(b))
        .join(',');
    };

    expect(root.querySelectorAll('button.sg-cell')).toHaveLength(25);
    expect(root.querySelectorAll('.sg-block')).toHaveLength(13);
    expect(root.querySelectorAll('.sg-block[data-tint]')).toHaveLength(13);
    expect(root.querySelector('.sg-board')?.classList.contains('sg-board--split-merge')).toBe(true);

    actions(root).primary.click();
    const initialShapes = blockShapes();
    const pinnedCells = cellsInBlock(5);
    for (let value = 1; value <= 4; value += 1) cell(root, value).click();
    expect(blockShapes()).toEqual(initialShapes);

    cell(root, 5).click();
    expect(root.querySelectorAll('.sg-block')).toHaveLength(13);
    expect(root.querySelectorAll('.sg-block--stable')).toHaveLength(1);
    expect(cellsInBlock(5)).toBe(pinnedCells);

    const afterFive = blockShapes();
    expect(afterFive).not.toEqual(initialShapes);
    expect(root.querySelector('.sg-block--stable')?.getAttribute('data-block-index')).toBe(
      cell(root, 5).dataset.blockIndex,
    );
    cell(root, 6).click();
    expect(blockShapes()).toEqual(afterFive);
    actions(root).primary.click();
    expect(root.dataset.phase).toBe('paused');
    expect(blockShapes()).toEqual(afterFive);
    actions(root).primary.click();
    expect(blockShapes()).toEqual(afterFive);

    actions(root).end.click();
    expect(root.dataset.phase).toBe('idle');
    expect(root.querySelectorAll('.sg-block')).toHaveLength(13);
    expect(root.querySelectorAll('.sg-block--stable')).toHaveLength(0);
    expect(root.querySelectorAll('button.sg-cell')).toHaveLength(25);
    ui.unmount();
    ui.container.remove();
  });

  it('forces split/merge off while reduced motion is active and restores it when unchecked', () => {
    const storage = prepData({ difficulty: 5, prepSeconds: 0 });
    storage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({
        pattern: 'grid',
        colorInterference: true,
        rotationSpeed: 'off',
        rotationMode: 'off',
        splitMergeLevel: 'high',
        reduceMotion: false,
        showNextHint: false,
        dimClicked: false,
      }),
    );
    const { root } = mountWith(storage);
    const splitMergeSelect = q<HTMLSelectElement>(root, 'select[aria-label="分裂合并干扰"]');
    const reduceCheckbox = q<HTMLInputElement>(
      root,
      'input[aria-label="减少动态效果（关闭旋转）"]',
    );
    const levelButton = (level: string): HTMLButtonElement =>
      q<HTMLButtonElement>(root, `.sg-seg__btn[data-level="${level}"]`);
    expect(root.querySelectorAll('.sg-block')).toHaveLength(13);
    expect(splitMergeSelect.value).toBe('high');
    expect(levelButton('high').getAttribute('aria-pressed')).toBe('true');

    reduceCheckbox.checked = true;
    reduceCheckbox.dispatchEvent(new Event('change'));
    expect(root.dataset.reduceMotion).toBe('true');
    expect(root.querySelectorAll('.sg-block')).toHaveLength(0);
    expect(root.querySelector('.sg-board')?.classList.contains('sg-board--split-merge')).toBe(
      false,
    );
    expect(splitMergeSelect.disabled).toBe(true);
    expect(splitMergeSelect.value).toBe('off');
    expect(root.dataset.splitMergeLevel).toBe('off');
    expect(levelButton('low').getAttribute('aria-pressed')).toBe('true');
    expect(JSON.parse(storage.getItem(PREFERENCES_KEY) ?? 'null')).toMatchObject({
      splitMergeLevel: 'high',
      reduceMotion: true,
    });

    reduceCheckbox.checked = false;
    reduceCheckbox.dispatchEvent(new Event('change'));
    expect(root.dataset.reduceMotion).toBe('false');
    expect(root.querySelectorAll('.sg-block')).toHaveLength(13);
    expect(splitMergeSelect.disabled).toBe(false);
    expect(splitMergeSelect.value).toBe('high');
    expect(levelButton('high').getAttribute('aria-pressed')).toBe('true');
  });

  it('morphs irregular boards on the high cadence, locks clicks, and freezes while paused', () => {
    const storage = prepData({ difficulty: 3, prepSeconds: 0 });
    const ui = mountWith(storage);
    const { root } = ui;
    const patternSelect = q<HTMLSelectElement>(root, 'select[aria-label="盘面模式"]');
    const morphSelect = q<HTMLSelectElement>(root, 'select[aria-label="动态形变/换位干扰"]');
    patternSelect.value = 'irregular';
    patternSelect.dispatchEvent(new Event('change'));
    expect(morphSelect.disabled).toBe(false);
    expect(morphSelect.value).toBe('off');
    morphSelect.value = 'high';
    morphSelect.dispatchEvent(new Event('change'));
    const dimCheckbox = q<HTMLInputElement>(root, 'input[aria-label="已点击数字置灰"]');
    dimCheckbox.checked = true;
    dimCheckbox.dispatchEvent(new Event('change'));
    expect(root.dataset.pattern).toBe('irregular');
    expect(root.dataset.rotationMode).toBe('off');
    expect(root.dataset.irregularMorphLevel).toBe('high');
    expect(root.dataset.irregularMorphSwap).toBe('true');
    expect(q<HTMLSelectElement>(root, 'select[aria-label="旋转模式"]').options).toHaveLength(0);

    const valuesInDom = (): number[] =>
      Array.from(root.querySelectorAll<HTMLButtonElement>('.sg-cell'))
        .map((button) => Number(button.dataset.value))
        .sort((a, b) => a - b);
    const clipSignature = (): string =>
      Array.from(root.querySelectorAll<HTMLButtonElement>('.sg-cell'))
        .map((button) => button.style.getPropertyValue('--sg-cell-clip'))
        .join('|');
    const targets = (): string => q(root, '.sg-target strong').textContent ?? '';
    const progress = root.querySelector('.sg-progress');
    const buttonsEnabled = (): boolean =>
      Array.from(root.querySelectorAll<HTMLButtonElement>('.sg-cell')).every(
        (button) => !button.disabled,
      );

    actions(root).primary.click();
    const initialClip = clipSignature();
    cell(root, 1).click();
    cell(root, 2).click();
    expect(root.dataset.irregularMorphing).toBe('false');
    cell(root, 3).focus();
    cell(root, 3).click();
    expect(root.dataset.irregularMorphing).toBe('true');
    const board = q(root, '.sg-board');
    expect(board.classList.contains('sg-board--morph-out')).toBe(true);
    expect(board.hasAttribute('inert')).toBe(true);
    expect(buttonsEnabled()).toBe(false);
    expect(progress?.getAttribute('aria-valuenow')).toBe('3');
    expect(targets()).toBe('4');
    cell(root, 4).click();
    expect(progress?.getAttribute('aria-valuenow')).toBe('3');
    expect(targets()).toBe('4');

    vi.advanceTimersByTime(180);
    expect(board.classList.contains('sg-board--morph-in')).toBe(true);
    expect(board.hasAttribute('inert')).toBe(true);
    expect(valuesInDom()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(clipSignature()).not.toBe(initialClip);
    for (const value of [1, 2, 3]) {
      expect(cell(root, value).classList.contains('sg-cell--done')).toBe(true);
    }
    vi.advanceTimersByTime(240);
    expect(root.dataset.irregularMorphing).toBe('false');
    expect(board.classList.contains('sg-board--morph-in')).toBe(false);
    expect(board.hasAttribute('inert')).toBe(false);
    expect(buttonsEnabled()).toBe(true);
    expect(progress?.getAttribute('aria-valuenow')).toBe('3');
    expect(targets()).toBe('4');
    expect(document.activeElement).toBe(cell(root, 3));
    expect(savedData(storage).days[TODAY]).toBeUndefined();

    cell(root, 4).click();
    cell(root, 5).click();
    expect(root.dataset.irregularMorphing).toBe('false');
    cell(root, 6).click();
    expect(root.dataset.irregularMorphing).toBe('true');
    const clipBeforePause = clipSignature();
    actions(root).primary.click();
    expect(root.dataset.phase).toBe('paused');
    vi.advanceTimersByTime(600);
    expect(root.dataset.irregularMorphing).toBe('true');
    expect(clipSignature()).toBe(clipBeforePause);
    expect(board.classList.contains('sg-board--morph-out')).toBe(true);
    expect(progress?.getAttribute('aria-valuenow')).toBe('6');
    actions(root).primary.click();
    expect(root.dataset.phase).toBe('running');
    vi.advanceTimersByTime(100);
    expect(board.classList.contains('sg-board--morph-out')).toBe(true);
    expect(board.classList.contains('sg-board--morph-in')).toBe(false);
    vi.advanceTimersByTime(80);
    expect(board.classList.contains('sg-board--morph-in')).toBe(true);
    expect(valuesInDom()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    vi.advanceTimersByTime(240);
    expect(root.dataset.irregularMorphing).toBe('false');
    expect(targets()).toBe('7');
    expect(buttonsEnabled()).toBe(true);

    for (const value of [7, 8, 9]) cell(root, value).click();
    expect(root.dataset.phase).toBe('finished');
    expect(savedData(storage).best['chrono:3']).toBeDefined();
    expect(savedData(storage).recent['chrono:3']).toHaveLength(1);
    ui.unmount();
    ui.container.remove();
  });

  it('resets irregular morph animations on end/restart and honors reduced motion', () => {
    const storage = prepData({ difficulty: 3, prepSeconds: 0 });
    const ui = mountWith(storage);
    const { root } = ui;
    const patternSelect = q<HTMLSelectElement>(root, 'select[aria-label="盘面模式"]');
    const morphSelect = q<HTMLSelectElement>(root, 'select[aria-label="动态形变/换位干扰"]');
    const swapCheckbox = q<HTMLInputElement>(root, 'input[aria-label="同时换位剩余数字"]');
    const reduceCheckbox = q<HTMLInputElement>(
      root,
      'input[aria-label="减少动态效果（关闭旋转）"]',
    );
    patternSelect.value = 'irregular';
    patternSelect.dispatchEvent(new Event('change'));
    morphSelect.value = 'high';
    morphSelect.dispatchEvent(new Event('change'));
    swapCheckbox.checked = false;
    swapCheckbox.dispatchEvent(new Event('change'));
    expect(root.dataset.irregularMorphLevel).toBe('high');
    expect(root.dataset.irregularMorphSwap).toBe('false');

    reduceCheckbox.checked = true;
    reduceCheckbox.dispatchEvent(new Event('change'));
    expect(root.dataset.irregularMorphLevel).toBe('off');
    expect(root.dataset.irregularMorphSwap).toBe('false');
    expect(morphSelect.disabled).toBe(true);
    expect(swapCheckbox.disabled).toBe(true);
    actions(root).primary.click();
    for (const value of [1, 2, 3, 4, 5, 6]) cell(root, value).click();
    vi.advanceTimersByTime(600);
    expect(root.dataset.irregularMorphing).toBe('false');
    expect(q(root, '.sg-board').className).not.toContain('morph');
    expect(q(root, '.sg-target strong').textContent).toBe('7');
    expect(q(root, '.sg-progress').getAttribute('aria-valuenow')).toBe('6');

    actions(root).end.click();
    reduceCheckbox.checked = false;
    reduceCheckbox.dispatchEvent(new Event('change'));
    expect(root.dataset.irregularMorphLevel).toBe('high');
    expect(root.dataset.irregularMorphSwap).toBe('false');
    expect(morphSelect.disabled).toBe(false);
    expect(swapCheckbox.disabled).toBe(false);

    actions(root).primary.click();
    for (const value of [1, 2, 3]) cell(root, value).click();
    expect(root.dataset.irregularMorphing).toBe('true');
    actions(root).restart.click();
    expect(root.dataset.irregularMorphing).toBe('false');
    expect(q(root, '.sg-board').className).not.toContain('morph');
    expect(root.dataset.phase).toBe('running');
    vi.advanceTimersByTime(600);
    expect(root.dataset.irregularMorphing).toBe('false');
    expect(q(root, '.sg-target strong').textContent).toBe('1');

    for (const value of [1, 2, 3]) cell(root, value).click();
    expect(root.dataset.irregularMorphing).toBe('true');
    actions(root).end.click();
    expect(root.dataset.irregularMorphing).toBe('false');
    expect(q(root, '.sg-board').className).not.toContain('morph');
    expect(root.dataset.phase).toBe('idle');
    vi.advanceTimersByTime(600);
    expect(root.querySelectorAll('button.sg-cell')).toHaveLength(9);
    expect(
      Array.from(root.querySelectorAll<HTMLButtonElement>('.sg-cell'))
        .map((button) => Number(button.dataset.value))
        .sort((a, b) => a - b),
    ).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(savedData(storage).best['chrono:3']).toBeUndefined();
    ui.unmount();
    ui.container.remove();
  });

  it('rotates circle rings with requestAnimationFrame and keeps clicks accurate', () => {
    const frames: FrameRequestCallback[] = [];
    const originalRaf = window.requestAnimationFrame;
    const originalCaf = window.cancelAnimationFrame;
    Object.defineProperty(window, 'requestAnimationFrame', {
      configurable: true,
      writable: true,
      value: (callback: FrameRequestCallback): number => {
        frames.push(callback);
        return frames.length;
      },
    });
    Object.defineProperty(window, 'cancelAnimationFrame', {
      configurable: true,
      writable: true,
      value: () => undefined,
    });
    try {
      const storage = prepData({ difficulty: 3, prepSeconds: 0 });
      const ui = mountWith(storage);
      const { root } = ui;
      const patternSelect = q<HTMLSelectElement>(root, 'select[aria-label="盘面模式"]');
      patternSelect.value = 'circle';
      patternSelect.dispatchEvent(new Event('change'));
      const rotationModeSelect = q<HTMLSelectElement>(root, 'select[aria-label="旋转模式"]');
      rotationModeSelect.value = 'same';
      rotationModeSelect.dispatchEvent(new Event('change'));
      const rotationSelect = q<HTMLSelectElement>(root, 'select[aria-label="旋转速度"]');
      rotationSelect.value = 'slow';
      rotationSelect.dispatchEvent(new Event('change'));
      actions(root).primary.click();
      expect(frames.length).toBeGreaterThan(0);

      vi.advanceTimersByTime(1000);
      const frame = frames.shift();
      expect(frame).toBeDefined();
      frame?.(Date.now());
      const board = q(root, '.sg-board');
      expect(board.style.transform).toBe('');
      const rings = Array.from(root.querySelectorAll<HTMLDivElement>('.sg-ring'));
      expect(rings[1]?.style.transform).toContain('rotate(');

      cell(root, 1).click();
      cell(root, 2).click();
      cell(root, 3).click();
      expect(q(root, '.sg-target strong').textContent).toBe('4');
      expect(actions(root).primary.textContent).toBe('暂停');
      expect(frames.length).toBeGreaterThan(0);
    } finally {
      Object.defineProperty(window, 'requestAnimationFrame', {
        configurable: true,
        writable: true,
        value: originalRaf,
      });
      Object.defineProperty(window, 'cancelAnimationFrame', {
        configurable: true,
        writable: true,
        value: originalCaf,
      });
    }
  });

  it('disables rotation when reduced motion is on', () => {
    const storage = prepData({ difficulty: 3, prepSeconds: 0 });
    const { root } = mountWith(storage);
    const patternSelect = q<HTMLSelectElement>(root, 'select[aria-label="盘面模式"]');
    patternSelect.value = 'circle';
    patternSelect.dispatchEvent(new Event('change'));
    const rotationModeSelect = q<HTMLSelectElement>(root, 'select[aria-label="旋转模式"]');
    rotationModeSelect.value = 'reverse';
    rotationModeSelect.dispatchEvent(new Event('change'));
    const rotationSelect = q<HTMLSelectElement>(root, 'select[aria-label="旋转速度"]');
    rotationSelect.value = 'fast';
    rotationSelect.dispatchEvent(new Event('change'));
    expect(root.dataset.rotationMode).toBe('reverse');
    const reduceCheckbox = q<HTMLInputElement>(
      root,
      'input[aria-label="减少动态效果（关闭旋转）"]',
    );
    reduceCheckbox.checked = true;
    reduceCheckbox.dispatchEvent(new Event('change'));
    expect(root.dataset.rotationMode).toBe('off');
    actions(root).primary.click();
    cell(root, 1).click();
    cell(root, 2).click();
    cell(root, 3).click();
    expect(q(root, '.sg-target strong').textContent).toBe('4');
    expect(q(root, '.sg-board').style.transform).toBe('');
    cell(root, 1).click();
    expect(q(root, '.sg-cell--wrong').textContent).toBe('1');
  });

  it('shows End only while active and aborts chrono attempts without recording history', () => {
    const storage = prepData({ difficulty: 3, prepSeconds: 3 });
    const ui = mountWith(storage);
    const { root } = ui;
    const { primary, end, restart } = actions(root);
    const before = savedData(storage);

    expect(end.textContent).toBe('结束');
    expect(end.hidden).toBe(true);
    primary.click();
    expect(primary.textContent).toBe('取消');
    expect(end.hidden).toBe(false);
    expect(restart.hidden).toBe(false);
    vi.advanceTimersByTime(1000);
    end.click();
    expect(root.dataset.phase).toBe('idle');
    expect(primary.textContent).toBe('开始');
    expect(end.hidden).toBe(true);
    expect(restart.hidden).toBe(true);
    expect(q(root, '.sg-overlay').hidden).toBe(true);
    expect(q(root, '.sg-meta__timer strong').textContent).toBe('0.0 秒');
    expect(savedData(storage)).toEqual(before);
    expect(q(root, '.sg-hint').textContent).toContain('已结束，本局未完成');

    primary.click();
    vi.advanceTimersByTime(3000);
    expect(primary.textContent).toBe('暂停');
    cell(root, 1).click();
    expect(q(root, '.sg-target strong').textContent).toBe('2');
    const orderBefore = Array.from(root.querySelectorAll<HTMLButtonElement>('button.sg-cell'))
      .map((button) => button.dataset.value)
      .join(',');
    end.click();
    expect(root.dataset.phase).toBe('idle');
    expect(primary.textContent).toBe('开始');
    expect(q(root, '.sg-hint').textContent).toContain('已结束，本局未完成');
    const orderAfter = Array.from(root.querySelectorAll<HTMLButtonElement>('button.sg-cell'))
      .map((button) => button.dataset.value)
      .join(',');
    expect(orderAfter).not.toBe(orderBefore);
    expect(savedData(storage)).toEqual(before);
    expect(savedData(storage).best['chrono:3']).toBeUndefined();
    expect(savedData(storage).days[TODAY]).toBeUndefined();
    expect(savedData(storage).recent['chrono:3']).toEqual([]);
  });

  it('settles only completed timed rounds when End is pressed', () => {
    const storage = prepData({ difficulty: 3, prepSeconds: 0 });
    const ui = mountWith(storage);
    const { root } = ui;
    const modeSelect = q<HTMLSelectElement>(root, 'select[aria-label="训练模式"]');
    modeSelect.value = 'timed';
    modeSelect.dispatchEvent(new Event('change'));
    const { primary, end } = actions(root);
    const before = savedData(storage);

    primary.click();
    vi.advanceTimersByTime(500);
    cell(root, 1).click();
    end.click();
    expect(root.dataset.phase).toBe('idle');
    expect(primary.textContent).toBe('开始');
    expect(q(root, '.sg-hint').textContent).toContain('未完成完整轮次');
    expect(savedData(storage)).toEqual(before);
    expect(savedData(storage).days[TODAY]).toBeUndefined();

    primary.click();
    vi.advanceTimersByTime(1000);
    finishChrono(root);
    expect(root.dataset.phase).toBe('running');
    vi.advanceTimersByTime(800);
    primary.click();
    expect(primary.textContent).toBe('继续');
    expect(end.hidden).toBe(false);
    end.click();
    expect(root.dataset.phase).toBe('idle');
    expect(primary.textContent).toBe('开始');
    expect(end.hidden).toBe(true);
    expect(q(root, '.sg-hint').textContent).toContain('已结算 1 轮');
    expect(q(root, '.sg-meta__timer strong').textContent).toBe('30.0 秒');
    const data = savedData(storage);
    const best = data.best['timed:3:30'];
    expect(best?.mode).toBe('timed');
    if (best?.mode === 'timed') expect(best.rounds).toBe(1);
    expect(data.days[TODAY]?.groups).toBe(1);
    expect(data.recent['timed:3:30']).toHaveLength(1);
    expect(data.recent['timed:3:30']?.[0]?.rounds).toBe(1);
    expect(data.best['chrono:3']).toBeUndefined();
  });

  it('rotates circle rings in alternating directions and freezes, resumes and resets cleanly', () => {
    const pending = new Map<number, FrameRequestCallback>();
    let nextFrameId = 0;
    const originalRaf = window.requestAnimationFrame;
    const originalCaf = window.cancelAnimationFrame;
    Object.defineProperty(window, 'requestAnimationFrame', {
      configurable: true,
      writable: true,
      value: (callback: FrameRequestCallback): number => {
        nextFrameId += 1;
        pending.set(nextFrameId, callback);
        return nextFrameId;
      },
    });
    Object.defineProperty(window, 'cancelAnimationFrame', {
      configurable: true,
      writable: true,
      value: (id: number): void => {
        pending.delete(id);
      },
    });
    const runNextFrame = (): void => {
      const first = pending.entries().next();
      if (first.done) return;
      pending.delete(first.value[0]);
      first.value[1](Date.now());
    };
    const angleOf = (el: Element): number => {
      const match = /rotate\((-?[\d.]+)deg\)/.exec((el as HTMLElement).style.transform);
      return match ? Number(match[1]) : 0;
    };
    try {
      const storage = prepData({ difficulty: 5, prepSeconds: 0 });
      const ui = mountWith(storage);
      const { root } = ui;
      const patternSelect = q<HTMLSelectElement>(root, 'select[aria-label="盘面模式"]');
      const rotationModeSelect = q<HTMLSelectElement>(root, 'select[aria-label="旋转模式"]');
      const rotationSelect = q<HTMLSelectElement>(root, 'select[aria-label="旋转速度"]');
      expect(rotationModeSelect.disabled).toBe(true);
      patternSelect.value = 'circle';
      patternSelect.dispatchEvent(new Event('change'));
      expect(rotationModeSelect.disabled).toBe(false);
      expect(rotationModeSelect.value).toBe('off');
      expect(rotationSelect.value).toBe('off');

      rotationModeSelect.value = 'reverse';
      rotationModeSelect.dispatchEvent(new Event('change'));
      expect(rotationSelect.value).toBe('slow');
      expect(root.dataset.rotationMode).toBe('reverse');
      expect(JSON.parse(storage.getItem(PREFERENCES_KEY) ?? 'null')).toMatchObject({
        pattern: 'circle',
        rotationMode: 'reverse',
        rotationSpeed: 'slow',
      });
      expect(root.querySelectorAll('.sg-ring')).toHaveLength(3);

      actions(root).primary.click();
      vi.advanceTimersByTime(1000);
      runNextFrame();
      let rings = Array.from(root.querySelectorAll<HTMLDivElement>('.sg-ring'));
      expect(rings.map((ring) => ring.dataset.ring)).toEqual(['0', '1', '2']);
      expect(angleOf(rings[0]!)).toBe(0);
      expect(angleOf(rings[1]!)).toBeGreaterThan(0);
      expect(angleOf(rings[2]!)).toBeLessThan(0);
      expect(Math.abs(angleOf(rings[1]!) + angleOf(rings[2]!))).toBeLessThan(0.02);
      expect(q(root, '.sg-board').style.transform).toBe('');

      cell(root, 1).click();
      expect(q(root, '.sg-target strong').textContent).toBe('2');

      actions(root).primary.click();
      expect(actions(root).primary.textContent).toBe('继续');
      const frozenFirst = rings[1]!.style.transform;
      const frozenSecond = rings[2]!.style.transform;
      vi.advanceTimersByTime(1000);
      runNextFrame();
      expect(rings[1]!.style.transform).toBe(frozenFirst);
      expect(rings[2]!.style.transform).toBe(frozenSecond);

      actions(root).primary.click();
      expect(actions(root).primary.textContent).toBe('暂停');
      const beforeResume = angleOf(rings[1]!);
      vi.advanceTimersByTime(1000);
      runNextFrame();
      expect(angleOf(rings[1]!)).toBeGreaterThan(beforeResume);
      expect(angleOf(rings[2]!)).toBeLessThan(0);

      actions(root).restart.click();
      rings = Array.from(root.querySelectorAll<HTMLDivElement>('.sg-ring'));
      expect(rings).toHaveLength(3);
      expect(rings.every((ring) => angleOf(ring) === 0)).toBe(true);
      vi.advanceTimersByTime(1000);
      runNextFrame();
      expect(angleOf(rings[1]!)).toBeGreaterThan(0);

      actions(root).end.click();
      expect(root.dataset.phase).toBe('idle');
      rings = Array.from(root.querySelectorAll<HTMLDivElement>('.sg-ring'));
      expect(rings.every((ring) => angleOf(ring) === 0)).toBe(true);
      const pendingAfterEnd = pending.size;
      vi.advanceTimersByTime(1000);
      expect(pending.size).toBe(pendingAfterEnd);
      expect(q(root, '.sg-hint').textContent).toContain('已结束');

      ui.unmount();
      ui.container.remove();
      const remounted = mountWith(storage);
      const root2 = remounted.root;
      expect(q<HTMLSelectElement>(root2, 'select[aria-label="旋转模式"]').value).toBe('reverse');
      expect(q<HTMLSelectElement>(root2, 'select[aria-label="旋转速度"]').value).toBe('slow');
    } finally {
      Object.defineProperty(window, 'requestAnimationFrame', {
        configurable: true,
        writable: true,
        value: originalRaf,
      });
      Object.defineProperty(window, 'cancelAnimationFrame', {
        configurable: true,
        writable: true,
        value: originalCaf,
      });
    }
  });

  it('keeps same-direction rotation on all rings and disables ring mode for irregular boards', () => {
    const pending = new Map<number, FrameRequestCallback>();
    let nextFrameId = 0;
    const originalRaf = window.requestAnimationFrame;
    const originalCaf = window.cancelAnimationFrame;
    Object.defineProperty(window, 'requestAnimationFrame', {
      configurable: true,
      writable: true,
      value: (callback: FrameRequestCallback): number => {
        nextFrameId += 1;
        pending.set(nextFrameId, callback);
        return nextFrameId;
      },
    });
    Object.defineProperty(window, 'cancelAnimationFrame', {
      configurable: true,
      writable: true,
      value: (id: number): void => {
        pending.delete(id);
      },
    });
    const angleOf = (el: Element): number => {
      const match = /rotate\((-?[\d.]+)deg\)/.exec((el as HTMLElement).style.transform);
      return match ? Number(match[1]) : 0;
    };
    try {
      const storage = prepData({ difficulty: 5, prepSeconds: 0 });
      const { root } = mountWith(storage);
      const patternSelect = q<HTMLSelectElement>(root, 'select[aria-label="盘面模式"]');
      const rotationModeSelect = q<HTMLSelectElement>(root, 'select[aria-label="旋转模式"]');
      const rotationSelect = q<HTMLSelectElement>(root, 'select[aria-label="旋转速度"]');
      patternSelect.value = 'circle';
      patternSelect.dispatchEvent(new Event('change'));
      rotationSelect.value = 'slow';
      rotationSelect.dispatchEvent(new Event('change'));
      expect(rotationModeSelect.value).toBe('same');
      actions(root).primary.click();
      vi.advanceTimersByTime(1000);
      const first = pending.entries().next();
      if (!first.done) {
        pending.delete(first.value[0]);
        first.value[1](Date.now());
      }
      const rings = Array.from(root.querySelectorAll<HTMLDivElement>('.sg-ring'));
      expect(angleOf(rings[1]!)).toBeGreaterThan(0);
      expect(angleOf(rings[2]!)).toBeGreaterThan(0);
      expect(angleOf(rings[1]!)).toBeCloseTo(angleOf(rings[2]!), 5);
      actions(root).end.click();

      patternSelect.value = 'irregular';
      patternSelect.dispatchEvent(new Event('change'));
      expect(rotationModeSelect.disabled).toBe(true);
      expect(rotationModeSelect.closest<HTMLElement>('.sg-field')?.hidden).toBe(true);
      expect(root.dataset.rotationMode).toBe('off');
      expect(q<HTMLSelectElement>(root, 'select[aria-label="动态形变/换位干扰"]').value).toBe(
        'off',
      );
      expect(q(root, '.sg-board').classList.contains('sg-board--irregular')).toBe(true);
    } finally {
      Object.defineProperty(window, 'requestAnimationFrame', {
        configurable: true,
        writable: true,
        value: originalRaf,
      });
      Object.defineProperty(window, 'cancelAnimationFrame', {
        configurable: true,
        writable: true,
        value: originalCaf,
      });
    }
  });
});
