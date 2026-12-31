import styles from './styles.css';
import {
  BOARD_PATTERNS,
  INTERFERENCE_LEVELS,
  IRREGULAR_MORPH_TRIGGER_EVERY,
  ROTATION_DEGREES_PER_SECOND,
  ROTATION_MODES,
  ROTATION_SPEEDS,
  SPLIT_MERGE_LEVELS,
  SPLIT_MERGE_TRIGGER_EVERY,
  generateBoardLayout,
  generateGridBlocks,
  morphRemainingValues,
} from './board';
import type {
  BoardCellLayout,
  BoardPattern,
  BoardLayout,
  GridBlock,
  InterferenceLevel,
  RotationMode,
  RotationSpeed,
  SplitMergeLevel,
} from './board';
import {
  PREFERENCES_KEY,
  applyInterferencePreset,
  loadPreferences,
  matchInterferenceLevel,
  normalizePreferencesForPattern,
  savePreferences,
} from './preferences';
import type { Preferences } from './preferences';
import {
  DAILY_GOALS,
  DIFFICULTIES,
  PREP_OPTIONS,
  TIMED_DURATIONS,
  createInitialState,
  dispatch,
} from './engine';
import type {
  DailyGoal,
  Difficulty,
  EngineAction,
  EngineConfig,
  EngineEnv,
  Mode,
  PrepSeconds,
  SessionResult,
  TimedDuration,
} from './engine';
import {
  addManualGroup,
  applySessionResult,
  chronoKey,
  clearData,
  computeStats,
  createDefaultData,
  exportData,
  isValidDateKey,
  loadData,
  saveData,
  timedKey,
  toDateKey,
} from './storage';
import type {
  BestRecord,
  BucketKey,
  LoadOutcome,
  Settings,
  StorageLike,
  StoredData,
} from './storage';

export interface MountOptions {
  storage?: StorageLike;
  env?: EngineEnv;
}

const CLEAR_BUTTON_LABEL = '清空数据（需二次确认）';

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setText(node: Element, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

function unavailableStorage(reason: string): StorageLike {
  const fail = (): never => {
    throw new Error(reason);
  };
  return {
    getItem: fail,
    setItem: fail,
    removeItem: fail,
    key: fail,
    get length(): number {
      throw new Error(reason);
    },
  };
}

function formatMs(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(2)} 秒`;
}

function formatClock(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSeconds = clamped / 1000;
  if (totalSeconds >= 60) {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds - minutes * 60;
    return `${minutes}:${seconds.toFixed(1).padStart(4, '0')}`;
  }
  return `${totalSeconds.toFixed(1)} 秒`;
}

function formatRoundAverage(ms: number | null): string {
  return ms === null ? '—' : formatMs(ms);
}

function formatPercent(value: number | null): string {
  if (value === null) return '—';
  const percent = value * 100;
  return `${Number.isInteger(percent) ? String(percent) : percent.toFixed(1)}%`;
}

function formatDateTime(timestamp: number): string {
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${toDateKey(date)} ${hh}:${mm}`;
}

function formatBestValue(record: BestRecord | undefined, mode: Mode): string {
  if (!record || record.mode !== mode) return '—';
  if (record.mode === 'chrono') return formatMs(record.timeMs);
  return `${record.rounds} 轮 · 正确率 ${formatPercent(record.accuracy)} · 平均每轮 ${formatRoundAverage(record.averageRoundTimeMs)}`;
}

function configFromSettings(settings: Settings): EngineConfig {
  return {
    mode: settings.mode,
    difficulty: settings.difficulty,
    timedDuration: settings.timedDuration,
    prepSeconds: settings.prepSeconds,
  };
}

function intensityForGroups(groups: number): 0 | 1 | 2 | 3 {
  if (groups <= 0) return 0;
  if (groups === 1) return 1;
  if (groups === 2) return 2;
  return 3;
}

function readDifficulty(value: string): Difficulty | null {
  const parsed = Number(value);
  return (DIFFICULTIES as readonly number[]).includes(parsed) ? (parsed as Difficulty) : null;
}

function readDuration(value: string): TimedDuration | null {
  const parsed = Number(value);
  return (TIMED_DURATIONS as readonly number[]).includes(parsed) ? (parsed as TimedDuration) : null;
}

function readPrep(value: string): PrepSeconds | null {
  const parsed = Number(value);
  return (PREP_OPTIONS as readonly number[]).includes(parsed) ? (parsed as PrepSeconds) : null;
}

function readDailyGoal(value: string): DailyGoal | null {
  const parsed = Number(value);
  return (DAILY_GOALS as readonly number[]).includes(parsed) ? (parsed as DailyGoal) : null;
}

/**
 * Mount the full Schulte-grid panel into the empty container handed over by
 * dsh-sidebar-suite. Returns a cleanup function that stops every timer and
 * removes every listener it created.
 */
export function mountSchulteGrid(container: HTMLElement, options: MountOptions = {}): () => void {
  let storage: StorageLike;
  let storageAccessError: string | null = null;
  try {
    storage = options.storage ?? window.localStorage;
  } catch (error) {
    storageAccessError = `本地存储不可用：${error instanceof Error ? error.message : String(error)}`;
    storage = unavailableStorage(storageAccessError);
  }
  const env: EngineEnv = options.env ?? { rng: Math.random, now: () => Date.now() };
  const loadOutcome: LoadOutcome =
    storageAccessError === null
      ? loadData(storage, env.now())
      : { data: createDefaultData(), recovered: false, backupKey: null, error: storageAccessError };
  let data: StoredData = loadOutcome.data;
  // A failed read or a failed quarantine backup must never overwrite the
  // original value in localStorage with in-memory defaults.
  let persistenceBlocked = loadOutcome.error !== null && loadOutcome.backupKey === null;
  let loadMessage: string | null = null;
  if (loadOutcome.error !== null) {
    if (loadOutcome.recovered && loadOutcome.backupKey !== null) {
      loadMessage = `本地数据读取失败，已备份原数据并恢复默认：${loadOutcome.error}（原数据备份键：${loadOutcome.backupKey}）`;
    } else if (loadOutcome.recovered) {
      loadMessage = `本地数据读取失败，备份原数据失败，已保留原数据且未写入默认数据：${loadOutcome.error}`;
    } else {
      loadMessage = `本地数据读取失败，已保留原数据且未写入默认数据：${loadOutcome.error}`;
    }
  }
  let actionMessage: string | null = null;
  let saveFailed = false;
  let preferencesSaveFailed = false;
  let preferences: Preferences = loadPreferences(storage);
  let state = createInitialState(configFromSettings(data.settings), env.rng);

  const initialDate = new Date(env.now());
  let calendarYear = initialDate.getFullYear();
  let calendarMonth = initialDate.getMonth();
  let selectedDate: string | null = toDateKey(initialDate);
  let clearArmed = false;
  let disposed = false;

  // DOM scaffolding ---------------------------------------------------------
  const root = createEl('div', 'schulte-grid');
  root.setAttribute('data-schulte-grid', '');
  root.dataset.pattern = preferences.pattern;
  const cardEl = createEl('div', 'sg-card');
  root.append(cardEl);
  const styleEl = createEl('style');
  styleEl.setAttribute('data-schulte-grid-style', '');
  styleEl.textContent = styles;
  container.append(styleEl, root);

  const noticeEl = createEl('p', 'sg-notice');
  noticeEl.setAttribute('role', 'alert');
  cardEl.append(noticeEl);

  const headerEl = createEl('header', 'sg-header');
  const titleEl = createEl('h2', 'sg-title', '舒尔特方格');
  const subtitleEl = createEl('p', 'sg-subtitle', '专注力训练 · 所有数据只保存在本机');
  headerEl.append(titleEl, subtitleEl);
  cardEl.append(headerEl);

  const summaryEl = createEl('section', 'sg-summary');
  summaryEl.setAttribute('aria-label', '今日概览');
  function summaryItem(labelText: string): { item: HTMLDivElement; value: HTMLElement } {
    const item = createEl('div', 'sg-summary__item');
    const label = createEl('span', 'sg-summary__label', labelText);
    const value = createEl('strong', 'sg-summary__value', '—');
    item.append(label, value);
    summaryEl.append(item);
    return { item, value };
  }
  const bestNowItem = summaryItem('当前最佳');
  const todayProgressItem = summaryItem('今日进度');
  const streakItem = summaryItem('连续打卡');
  cardEl.append(summaryEl);

  // Clicking the item itself does nothing; keep the unused binding explicit.
  void bestNowItem;
  void todayProgressItem;
  void streakItem;

  function field(labelText: string): { wrapper: HTMLLabelElement; text: HTMLSpanElement } {
    const wrapper = createEl('label', 'sg-field');
    const text = createEl('span', undefined, labelText);
    wrapper.append(text);
    return { wrapper, text };
  }

  const fieldsEl = createEl('div', 'sg-fields');
  fieldsEl.setAttribute('role', 'group');
  fieldsEl.setAttribute('aria-label', '训练设置');

  const modeField = field('模式');
  const modeSelect = createEl('select', 'sg-select');
  modeSelect.setAttribute('aria-label', '训练模式');
  const modeOptions: Array<[Mode, string]> = [
    ['chrono', '正计时'],
    ['timed', '倒计时'],
  ];
  for (const [value, label] of modeOptions) {
    const option = createEl('option', undefined, label);
    option.value = value;
    modeSelect.append(option);
  }
  modeField.wrapper.append(modeSelect);
  fieldsEl.append(modeField.wrapper);

  const difficultyField = field('难度');
  const difficultySelect = createEl('select', 'sg-select');
  difficultySelect.setAttribute('aria-label', '方格难度');
  for (const value of DIFFICULTIES) {
    const option = createEl('option', undefined, `${value}×${value}`);
    option.value = String(value);
    difficultySelect.append(option);
  }
  difficultyField.wrapper.append(difficultySelect);
  fieldsEl.append(difficultyField.wrapper);

  // More settings stay collapsed, and are locked while a session is active.
  const moreDetailsEl = createEl('details', 'sg-more');
  const moreSummaryEl = createEl('summary', undefined, '训练设置');
  moreSummaryEl.setAttribute('aria-controls', 'sg-training-settings');
  moreSummaryEl.setAttribute('aria-expanded', 'false');
  moreDetailsEl.append(moreSummaryEl);
  const moreContentEl = createEl('div', 'sg-more__body');
  moreContentEl.id = 'sg-training-settings';
  moreContentEl.hidden = true;
  moreContentEl.tabIndex = -1;
  moreContentEl.setAttribute('role', 'dialog');
  moreContentEl.setAttribute('aria-label', '训练设置');

  const durationField = field('时长');
  const durationSelect = createEl('select', 'sg-select');
  durationSelect.setAttribute('aria-label', '倒计时时长');
  for (const value of TIMED_DURATIONS) {
    const option = createEl('option', undefined, `${value} 秒`);
    option.value = String(value);
    durationSelect.append(option);
  }
  durationField.wrapper.append(durationSelect);

  const prepField = field('准备倒计时');
  const prepSelect = createEl('select', 'sg-select');
  prepSelect.setAttribute('aria-label', '开始前准备倒计时');
  for (const value of PREP_OPTIONS) {
    const option = createEl('option', undefined, value === 0 ? '关闭' : `${value} 秒`);
    option.value = String(value);
    prepSelect.append(option);
  }
  prepField.wrapper.append(prepSelect);

  const patternField = field('盘面 / 形状');
  const patternSelect = createEl('select', 'sg-select');
  patternSelect.setAttribute('aria-label', '盘面模式');
  const patternOptions: Array<[BoardPattern, string]> = [
    ['grid', '基础网格'],
    ['irregular', '不规则'],
    ['circle', '圆盘'],
  ];
  for (const [value, label] of patternOptions) {
    const option = createEl('option', undefined, label);
    option.value = value;
    patternSelect.append(option);
  }
  patternField.wrapper.append(patternSelect);

  const interferenceGroupEl = createEl('div', 'sg-interference');
  interferenceGroupEl.append(createEl('span', 'sg-field__label', '干扰等级'));
  const interferenceSegEl = createEl('div', 'sg-seg');
  interferenceSegEl.setAttribute('role', 'group');
  interferenceSegEl.setAttribute('aria-label', '干扰等级');
  const interferenceLabels: Record<InterferenceLevel, string> = {
    none: '无',
    low: '低',
    medium: '中',
    high: '高',
  };
  const interferenceButtons: HTMLButtonElement[] = [];
  for (const level of INTERFERENCE_LEVELS) {
    const button = createEl('button', 'sg-seg__btn', interferenceLabels[level]);
    button.type = 'button';
    button.dataset.level = level;
    button.setAttribute('aria-label', `干扰等级：${interferenceLabels[level]}`);
    button.setAttribute('aria-pressed', 'false');
    interferenceButtons.push(button);
    interferenceSegEl.append(button);
  }
  interferenceGroupEl.append(interferenceSegEl);
  const interferenceCustomEl = createEl('span', 'sg-interference__custom', '自定义');
  interferenceCustomEl.hidden = true;
  interferenceGroupEl.append(interferenceCustomEl);

  const colorLabel = createEl('label', 'sg-check sg-check--wide');
  const colorCheckbox = createEl('input');
  colorCheckbox.type = 'checkbox';
  colorCheckbox.setAttribute('aria-label', '颜色干扰');
  colorLabel.append(colorCheckbox, createEl('span', undefined, '颜色干扰'));

  const nextHintLabel = createEl('label', 'sg-check sg-check--wide');
  const nextHintCheckbox = createEl('input');
  nextHintCheckbox.type = 'checkbox';
  nextHintCheckbox.setAttribute('aria-label', '显示下一个数字提示');
  nextHintLabel.append(nextHintCheckbox, createEl('span', undefined, '显示下一个数字提示'));

  const dimClickedLabel = createEl('label', 'sg-check sg-check--wide');
  const dimClickedCheckbox = createEl('input');
  dimClickedCheckbox.type = 'checkbox';
  dimClickedCheckbox.setAttribute('aria-label', '已点击数字置灰');
  dimClickedLabel.append(dimClickedCheckbox, createEl('span', undefined, '已点击数字置灰'));

  const rotationModeField = field('旋转模式');
  const rotationModeSelect = createEl('select', 'sg-select');
  rotationModeSelect.setAttribute('aria-label', '旋转模式');
  const rotationModeLabels: Record<RotationMode, string> = {
    off: '关闭',
    whole: '整体旋转',
    same: '同向旋转',
    reverse: '内外反向旋转',
  };
  rotationModeField.wrapper.append(rotationModeSelect);

  const rotationField = field('旋转速度');
  const rotationSelect = createEl('select', 'sg-select');
  rotationSelect.setAttribute('aria-label', '旋转速度');
  const rotationOptions: Array<[RotationSpeed, string]> = [
    ['off', '关闭'],
    ['slow', '慢速'],
    ['medium', '中速'],
    ['fast', '快速'],
  ];
  for (const [value, label] of rotationOptions) {
    const option = createEl('option', undefined, label);
    option.value = value;
    rotationSelect.append(option);
  }
  rotationField.wrapper.append(rotationSelect);

  const splitMergeField = field('分裂合并干扰');
  splitMergeField.wrapper.classList.add('sg-field--wide');
  const splitMergeSelect = createEl('select', 'sg-select');
  splitMergeSelect.setAttribute('aria-label', '分裂合并干扰');
  const splitMergeOptions: Array<[SplitMergeLevel, string]> = [
    ['off', '关闭'],
    ['low', `低 · 每 ${SPLIT_MERGE_TRIGGER_EVERY.low} 个数字`],
    ['medium', `中 · 每 ${SPLIT_MERGE_TRIGGER_EVERY.medium} 个数字`],
    ['high', `高 · 每 ${SPLIT_MERGE_TRIGGER_EVERY.high} 个数字`],
  ];
  for (const [value, label] of splitMergeOptions) {
    const option = createEl('option', undefined, label);
    option.value = value;
    splitMergeSelect.append(option);
  }
  splitMergeField.wrapper.append(splitMergeSelect);

  const irregularMorphField = field('动态形变 / 换位干扰');
  irregularMorphField.wrapper.classList.add('sg-field--wide');
  const irregularMorphSelect = createEl('select', 'sg-select');
  irregularMorphSelect.setAttribute('aria-label', '动态形变/换位干扰');
  const irregularMorphOptions: Array<[SplitMergeLevel, string]> = [
    ['off', '关闭'],
    ['low', `低 · 每 ${IRREGULAR_MORPH_TRIGGER_EVERY.low} 个数字`],
    ['medium', `中 · 每 ${IRREGULAR_MORPH_TRIGGER_EVERY.medium} 个数字`],
    ['high', `高 · 每 ${IRREGULAR_MORPH_TRIGGER_EVERY.high} 个数字`],
  ];
  for (const [value, label] of irregularMorphOptions) {
    const option = createEl('option', undefined, label);
    option.value = value;
    irregularMorphSelect.append(option);
  }
  irregularMorphField.wrapper.append(irregularMorphSelect);

  const irregularSwapLabel = createEl('label', 'sg-check sg-check--wide');
  const irregularSwapCheckbox = createEl('input');
  irregularSwapCheckbox.type = 'checkbox';
  irregularSwapCheckbox.setAttribute('aria-label', '同时换位剩余数字');
  irregularSwapLabel.append(irregularSwapCheckbox, createEl('span', undefined, '同时换位剩余数字'));

  const reduceLabel = createEl('label', 'sg-check sg-check--wide');
  const reduceMotionCheckbox = createEl('input');
  reduceMotionCheckbox.type = 'checkbox';
  reduceMotionCheckbox.setAttribute('aria-label', '减少动态效果（关闭旋转）');
  reduceLabel.append(reduceMotionCheckbox, createEl('span', undefined, '减少动态效果 / 关闭旋转'));
  const preferenceNoteEl = createEl(
    'p',
    'sg-note',
    '训练中会锁定玩法设置。基础网格使用分裂合并，不规则盘使用动态形变与剩余数字换位，圆盘使用同向或内外反向旋转；切换盘面会自动纠正不适用设置。开启“减少动态效果”后会停用旋转、分裂合并、形变换位动画和抖动，取消后恢复原设置。下一个数字提示与已点击置灰默认关闭，重置本局或清空历史数据不会重置这些设置。',
  );
  const moreLockNoticeEl = createEl(
    'p',
    'sg-more__lock',
    '训练进行中：设置已锁定。暂停或结束本局后即可修改。',
  );
  moreLockNoticeEl.hidden = true;
  moreLockNoticeEl.setAttribute('role', 'status');
  const settingsGroup = (title: string, children: HTMLElement[]): HTMLElement => {
    const groupEl = createEl('section', 'sg-settings-group');
    groupEl.append(createEl('h3', 'sg-settings-group__title', title));
    const gridEl = createEl('div', 'sg-settings-grid');
    gridEl.append(...children);
    groupEl.append(gridEl);
    return groupEl;
  };
  moreContentEl.append(
    moreLockNoticeEl,
    settingsGroup('基础', [durationField.wrapper, prepField.wrapper, patternField.wrapper]),
    settingsGroup('干扰', [
      interferenceGroupEl,
      colorLabel,
      splitMergeField.wrapper,
      irregularMorphField.wrapper,
      irregularSwapLabel,
      rotationModeField.wrapper,
      rotationField.wrapper,
    ]),
    settingsGroup('辅助', [nextHintLabel, dimClickedLabel]),
    settingsGroup('无障碍', [reduceLabel]),
    preferenceNoteEl,
  );
  root.append(moreContentEl);

  const trainEl = createEl('section', 'sg-train');
  trainEl.setAttribute('aria-label', '训练区');
  const metaEl = createEl('div', 'sg-meta');
  const metaDifficultyEl = createEl('span');
  const metaModeEl = createEl('span');
  const metaTimerEl = createEl('span', 'sg-meta__timer');
  const metaTimerLabelEl = createEl('span');
  const metaTimerValueEl = createEl('strong');
  metaTimerEl.append(metaTimerLabelEl, document.createTextNode(' '), metaTimerValueEl);
  metaEl.append(metaDifficultyEl, metaModeEl);

  const targetEl = createEl('p', 'sg-target');
  const targetLabelEl = createEl('span', undefined, '下一个数字');
  const targetValueEl = createEl('strong', undefined, '1');
  targetEl.append(targetLabelEl, targetValueEl);

  const progressEl = createEl('div', 'sg-progress');
  progressEl.setAttribute('role', 'progressbar');
  progressEl.setAttribute('aria-label', '本轮进度');
  progressEl.setAttribute('aria-valuemin', '0');
  progressEl.setAttribute('aria-valuemax', '0');
  progressEl.setAttribute('aria-valuenow', '0');
  progressEl.setAttribute('aria-valuetext', '0/0');
  const progressFillEl = createEl('div', 'sg-progress__fill');
  const progressTextEl = createEl('span', 'sg-progress__text', '0/0');
  progressEl.append(progressFillEl);

  const hudEl = createEl('div', 'sg-hud');
  const hudTopEl = createEl('div', 'sg-hud__top');
  const hudRightEl = createEl('div', 'sg-hud__right');
  hudRightEl.append(metaTimerEl, progressTextEl);
  hudTopEl.append(targetEl, hudRightEl);
  hudEl.append(hudTopEl, metaEl, progressEl);

  const boardWrapEl = createEl('div', 'sg-board-wrap');
  const boardEl = createEl('div', 'sg-board');
  boardEl.setAttribute('role', 'group');
  boardEl.setAttribute('aria-label', '数字方格');
  const overlayEl = createEl('div', 'sg-overlay');
  overlayEl.setAttribute('aria-live', 'polite');
  boardWrapEl.append(boardEl, overlayEl);

  const statusEl = createEl('p', 'sg-status');
  statusEl.setAttribute('aria-live', 'polite');
  const hintEl = createEl('p', 'sg-hint');
  hintEl.setAttribute('role', 'status');
  hintEl.setAttribute('aria-live', 'polite');

  const actionsEl = createEl('div', 'sg-actions');
  const primaryBtn = createEl('button', 'sg-btn sg-btn--primary');
  primaryBtn.type = 'button';
  const endBtn = createEl('button', 'sg-btn sg-btn--end', '结束');
  endBtn.type = 'button';
  endBtn.setAttribute('aria-label', '结束当前训练并回到待机状态');
  const restartBtn = createEl('button', 'sg-btn', '重新开始');
  restartBtn.type = 'button';
  restartBtn.setAttribute('aria-label', '重新开始训练（当前这组不记成绩）');
  const cancelBtn = createEl('button', 'sg-btn', '取消');
  cancelBtn.type = 'button';
  cancelBtn.setAttribute('aria-label', '取消本次准备（不记成绩）');
  actionsEl.append(primaryBtn, endBtn, restartBtn, cancelBtn);
  trainEl.append(hudEl, boardWrapEl, statusEl, hintEl, actionsEl);

  const topbarEl = createEl('div', 'sg-topbar');
  const resetBtn = createEl('button', 'sg-btn sg-reset', '重置');
  resetBtn.type = 'button';
  resetBtn.setAttribute('aria-label', '重置当前训练（不删除历史记录）');
  topbarEl.append(fieldsEl, moreDetailsEl, resetBtn);

  const dashboardEl = createEl('div', 'sg-dashboard right-panel');

  const statsPanel = createEl('details', 'sg-panel sg-panel--stats');
  statsPanel.setAttribute('aria-label', '打卡统计');
  statsPanel.open = true;
  statsPanel.append(createEl('summary', undefined, '打卡统计'));
  const tilesEl = createEl('div', 'sg-tiles');
  type TileKey =
    'today' | 'status' | 'current' | 'longest' | 'maxDay' | 'totalDays' | 'totalGroups';
  const tileValues: Record<TileKey, HTMLElement> = {
    today: createEl('span'),
    status: createEl('span'),
    current: createEl('span'),
    longest: createEl('span'),
    maxDay: createEl('span'),
    totalDays: createEl('span'),
    totalGroups: createEl('span'),
  };
  function tile(labelText: string, key: TileKey): HTMLDivElement {
    const item = createEl('div', 'sg-tile');
    const label = createEl('span', 'sg-tile__label', labelText);
    const value = tileValues[key];
    value.className = 'sg-tile__value';
    item.append(label, value);
    tilesEl.append(item);
    return item;
  }
  tile('今日完成', 'today');
  tile('今日状态', 'status');
  tile('当前连续', 'current');
  tile('最长连续', 'longest');
  tile('单日最多', 'maxDay');
  tile('总训练天数', 'totalDays');
  tile('总训练组数', 'totalGroups');
  statsPanel.append(tilesEl);
  dashboardEl.append(statsPanel);

  const bestPanel = createEl('section', 'sg-panel');
  bestPanel.setAttribute('aria-label', '最佳记录');
  bestPanel.append(createEl('h3', undefined, '最佳记录'));
  const currentBestEl = createEl('div', 'sg-current-best');
  const currentBestLabelEl = createEl('span', 'sg-current-best__label', '当前配置最佳');
  const currentBestConfigEl = createEl('span', 'sg-current-best__config');
  const currentBestValueEl = createEl('strong', 'sg-current-best__value', '暂无记录');
  currentBestEl.append(currentBestLabelEl, currentBestConfigEl, currentBestValueEl);
  bestPanel.append(currentBestEl);
  const allBestDetails = createEl('details');
  allBestDetails.id = 'sg-all-best';
  const allBestSummary = createEl('summary', undefined, '全部最佳记录（21 项）');
  allBestDetails.append(allBestSummary);
  const allBestWrap = createEl('div', 'sg-table-wrap');
  const allBestTable = createEl('table', 'sg-table');
  const allBestHead = createEl('thead');
  const allBestHeadRow = createEl('tr');
  for (const heading of ['难度', '模式 / 时长', '最佳成绩']) {
    const th = createEl('th');
    th.scope = 'col';
    th.textContent = heading;
    allBestHeadRow.append(th);
  }
  allBestHead.append(allBestHeadRow);
  const allBestBody = createEl('tbody');
  allBestTable.append(allBestHead, allBestBody);
  allBestWrap.append(allBestTable);
  allBestDetails.append(allBestWrap);
  bestPanel.append(allBestDetails);
  dashboardEl.append(bestPanel);

  const recentPanel = createEl('section', 'sg-panel');
  recentPanel.setAttribute('aria-label', '最近成绩');
  recentPanel.append(createEl('h3', undefined, '最近成绩'));
  const recentCaptionEl = createEl('p', 'sg-caption');
  const recentListEl = createEl('ol', 'sg-recent');
  const recentEmptyEl = createEl('p', 'sg-empty', '当前配置还没有训练记录。');
  recentPanel.append(recentCaptionEl, recentListEl, recentEmptyEl);
  dashboardEl.append(recentPanel);

  const calendarDetails = createEl('details', 'sg-panel');
  calendarDetails.append(createEl('summary', undefined, '月历热力图与打卡'));
  const calendarBody = createEl('div');
  const calendarNavEl = createEl('div', 'sg-cal__nav');
  const prevMonthBtn = createEl('button', 'sg-btn sg-btn--small', '上个月');
  prevMonthBtn.type = 'button';
  prevMonthBtn.setAttribute('aria-label', '上一个月');
  const monthLabelEl = createEl('strong', 'sg-cal__month');
  const nextMonthBtn = createEl('button', 'sg-btn sg-btn--small', '下个月');
  nextMonthBtn.type = 'button';
  nextMonthBtn.setAttribute('aria-label', '下一个月');
  const currentMonthBtn = createEl('button', 'sg-btn sg-btn--small', '回到本月');
  currentMonthBtn.type = 'button';
  currentMonthBtn.setAttribute('aria-label', '回到本月');
  calendarNavEl.append(prevMonthBtn, monthLabelEl, nextMonthBtn, currentMonthBtn);
  const weekdaysEl = createEl('div', 'sg-cal__weekdays');
  for (const weekday of ['一', '二', '三', '四', '五', '六', '日']) {
    const span = createEl('span', undefined, weekday);
    span.setAttribute('aria-hidden', 'true');
    weekdaysEl.append(span);
  }
  const calendarGridEl = createEl('div', 'sg-cal__grid');
  calendarGridEl.setAttribute('role', 'group');
  calendarGridEl.setAttribute('aria-label', '月历热力图');
  const dayDetailEl = createEl('div', 'sg-day');
  calendarBody.append(calendarNavEl, weekdaysEl, calendarGridEl, dayDetailEl);
  calendarDetails.append(calendarBody);
  dashboardEl.append(calendarDetails);

  const settingsDetails = createEl('details', 'sg-panel');
  settingsDetails.append(createEl('summary', undefined, '设置与数据'));
  const settingsContentEl = createEl('div', 'sg-settings');
  const goalField = field('每日目标');
  const goalSelect = createEl('select', 'sg-select');
  goalSelect.setAttribute('aria-label', '每日目标组数');
  for (const value of DAILY_GOALS) {
    const option = createEl('option', undefined, `${value} 组`);
    option.value = String(value);
    goalSelect.append(option);
  }
  goalField.wrapper.append(goalSelect);
  const makeupLabel = createEl('label', 'sg-check');
  const makeupCheckbox = createEl('input');
  makeupCheckbox.type = 'checkbox';
  makeupCheckbox.setAttribute('aria-label', '允许手动补卡');
  makeupLabel.append(makeupCheckbox, createEl('span', undefined, '允许手动补卡（只补过去日期）'));
  const dataActionsEl = createEl('div', 'sg-data-actions');
  const exportBtn = createEl('button', 'sg-btn', '导出 JSON');
  exportBtn.type = 'button';
  exportBtn.setAttribute('aria-label', '导出全部训练数据为 JSON 文件');
  const clearBtn = createEl('button', 'sg-btn', CLEAR_BUTTON_LABEL);
  clearBtn.type = 'button';
  clearBtn.setAttribute('aria-label', '清空全部训练数据');
  dataActionsEl.append(exportBtn, clearBtn);
  const privacyEl = createEl(
    'p',
    'sg-privacy',
    '隐私：全部数据仅保存在此浏览器的 localStorage，不联网、不上传；训练数据可通过上面的按钮导出。',
  );
  settingsContentEl.append(goalField.wrapper, makeupLabel, dataActionsEl, privacyEl);
  settingsDetails.append(settingsContentEl);
  dashboardEl.append(settingsDetails);

  const layoutEl = createEl('div', 'sg-layout');
  const mainEl = createEl('div', 'sg-main left-panel');
  mainEl.append(topbarEl, trainEl);
  layoutEl.append(mainEl, dashboardEl);
  cardEl.append(layoutEl);

  // Runtime state -----------------------------------------------------------
  let lastTickAt = env.now();
  let tickTimer: number | null = null;
  let hintTimer: number | null = null;
  let clearTimer: number | null = null;
  let resetTimer: number | null = null;
  let resetArmed = false;
  let revokeTimer: number | null = null;
  let pendingExportUrl: string | null = null;
  let lastResultIsNewBest = false;
  let pendingDashboardToggle: {
    details: HTMLDetailsElement;
    summary: HTMLElement;
    scrollTop: number;
  } | null = null;
  let programmaticAllBestScroll = false;
  let dashboardScrollFrame: number | null = null;
  let cellButtons: HTMLButtonElement[] = [];
  let ringEls: HTMLDivElement[] = [];
  let gridBlockLayer: HTMLDivElement | null = null;
  let gridBlocks: GridBlock[] = [];
  let renderedGridBlocksKey = '';
  let renderedGridSignature = '';
  let renderedOverlaySignature = '';
  const wrongTimers = new Map<number, number>();
  const hitTimers = new Map<number, number>();
  let frameHandle: number | null = null;
  let lastFrameAt = 0;
  let rotationDeg = 0;
  let rotationBoost = 0;
  let morphing = false;
  let morphTimer: number | null = null;
  let morphStepRemainingMs = 0;
  let morphStepDeadline = 0;
  let morphFocusValue: number | null = null;
  let pendingMorph: { values: number[]; layout: BoardLayout; stage: 'out' | 'in' } | null = null;
  const cellTints = ['#f7f9fc', '#e8f2fc', '#eaf6ef', '#f1eefb', '#faf4e8', '#edf4f8'];

  function isSettingsLocked(): boolean {
    return state.phase === 'preparing' || state.phase === 'running' || state.phase === 'paused';
  }

  function reducedMotionActive(): boolean {
    if (preferences.reduceMotion) return true;
    try {
      return (
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      );
    } catch {
      return false;
    }
  }

  function effectiveRotationMode(): RotationMode {
    if (reducedMotionActive() || preferences.pattern !== 'circle') return 'off';
    if (preferences.rotationMode !== 'same' && preferences.rotationMode !== 'reverse') return 'off';
    if (preferences.rotationSpeed === 'off') return 'off';
    return preferences.rotationMode;
  }

  function effectiveRotationSpeed(): RotationSpeed {
    if (reducedMotionActive() || effectiveRotationMode() === 'off') return 'off';
    return preferences.rotationSpeed;
  }

  function rotationMotionEnabled(): boolean {
    return effectiveRotationMode() !== 'off' && effectiveRotationSpeed() !== 'off';
  }

  function effectiveSplitMergeLevel(): SplitMergeLevel {
    if (reducedMotionActive() || preferences.pattern !== 'grid') return 'off';
    return preferences.splitMergeLevel;
  }

  function effectiveIrregularMorphLevel(): SplitMergeLevel {
    if (reducedMotionActive() || preferences.pattern !== 'irregular') return 'off';
    return preferences.irregularMorphLevel;
  }

  function applyBoardRotation(): void {
    if (preferences.pattern !== 'circle') {
      boardEl.style.transform = '';
      return;
    }
    boardEl.style.transform = '';
    const mode = effectiveRotationMode();
    for (const group of ringEls) {
      const ring = Number(group.dataset.ring);
      const direction =
        ring <= 0 || mode === 'off' ? 0 : mode === 'reverse' ? (ring % 2 === 1 ? 1 : -1) : 1;
      const angle = rotationDeg * direction;
      group.style.transform = `rotate(${angle.toFixed(2)}deg)`;
    }
  }

  function resetBoardRotation(): void {
    rotationDeg = 0;
    rotationBoost = 0;
    if (frameHandle !== null && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(frameHandle);
    }
    frameHandle = null;
    lastFrameAt = 0;
    applyBoardRotation();
  }

  function stepRotationFrame(): void {
    frameHandle = null;
    if (disposed) return;
    const now = env.now();
    const dt = lastFrameAt === 0 ? 0 : Math.min(64, Math.max(0, now - lastFrameAt));
    lastFrameAt = now;
    let changed = false;
    if (dt > 0 && state.phase === 'running') {
      const degreesPerSecond = ROTATION_DEGREES_PER_SECOND[effectiveRotationSpeed()];
      if (degreesPerSecond > 0) {
        rotationDeg += (degreesPerSecond * dt) / 1000;
        changed = true;
      }
      if (rotationBoost !== 0) {
        const maxStep = (150 * dt) / 1000;
        const step = Math.sign(rotationBoost) * Math.min(Math.abs(rotationBoost), maxStep);
        rotationDeg += step;
        rotationBoost -= step;
        if (Math.abs(rotationBoost) < 0.01) rotationBoost = 0;
        changed = true;
      }
    }
    if (changed) applyBoardRotation();
    const stillSpinning = state.phase === 'running' && rotationMotionEnabled();
    const pendingBoost = state.phase === 'running' && rotationBoost !== 0;
    if ((stillSpinning || pendingBoost) && typeof window.requestAnimationFrame === 'function') {
      frameHandle = window.requestAnimationFrame(stepRotationFrame);
    } else if (!stillSpinning && !pendingBoost) {
      lastFrameAt = 0;
    }
  }

  function ensureRotationLoop(): void {
    if (disposed || frameHandle !== null) return;
    if (typeof window.requestAnimationFrame !== 'function') return;
    if (state.phase !== 'running') return;
    const shouldRun = rotationMotionEnabled() || rotationBoost !== 0;
    if (!shouldRun) return;
    lastFrameAt = env.now();
    frameHandle = window.requestAnimationFrame(stepRotationFrame);
  }

  function triggerStepRotation(kind: 'click' | 'round'): void {
    if (!rotationMotionEnabled()) return;
    const magnitude = kind === 'round' ? 35 + env.rng() * 35 : 10 + env.rng() * 14;
    const direction = env.rng() < 0.5 ? -1 : 1;
    const delta = direction * magnitude;
    if (typeof window.requestAnimationFrame === 'function') {
      rotationBoost += delta;
      ensureRotationLoop();
    } else {
      rotationDeg += delta;
      applyBoardRotation();
    }
  }

  function gridSeed(level: SplitMergeLevel, grid: readonly number[], salt: number): number {
    const text = `${level}:${grid.join(',')}:${salt}`;
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0 || 1;
  }

  function gridBlocksKey(level: SplitMergeLevel, difficulty: number): string {
    return `${difficulty}:${level}:${state.grid.join(',')}`;
  }

  function applyGridBlocks(stableCellsKey = ''): void {
    const level = effectiveSplitMergeLevel();
    const active = preferences.pattern === 'grid' && level !== 'off' && gridBlocks.length > 0;
    boardEl.classList.toggle('sg-board--split-merge', active);
    if (gridBlockLayer !== null) gridBlockLayer.replaceChildren();
    if (!active || gridBlockLayer === null) {
      for (const button of cellButtons) delete button.dataset.blockIndex;
      return;
    }
    const cellToBlock = new Map<number, number>();
    for (const [blockIndex, block] of gridBlocks.entries()) {
      const blockEl = createEl('div', 'sg-block');
      blockEl.dataset.blockIndex = String(blockIndex);
      if (stableCellsKey !== '' && block.cells.join('-') === stableCellsKey) {
        blockEl.classList.add('sg-block--stable');
      }
      blockEl.style.gridColumn = `${block.col + 1} / span ${block.cols}`;
      blockEl.style.gridRow = `${block.row + 1} / span ${block.rows}`;
      if (preferences.colorInterference) {
        const firstCell = block.cells[0];
        const representative = firstCell === undefined ? 0 : (state.grid[firstCell] ?? 0);
        blockEl.dataset.tint = String(representative % cellTints.length);
      }
      gridBlockLayer.append(blockEl);
      for (const cell of block.cells) cellToBlock.set(cell, blockIndex);
    }
    for (const [cellIndex, button] of cellButtons.entries()) {
      const blockIndex = cellToBlock.get(cellIndex);
      if (blockIndex === undefined) delete button.dataset.blockIndex;
      else button.dataset.blockIndex = String(blockIndex);
    }
  }

  function reorganizeGridBlocks(clickedValue: number, next: typeof state): void {
    const level = effectiveSplitMergeLevel();
    if (level === 'off' || gridBlocks.length === 0) return;
    const pinIndex = next.grid.indexOf(clickedValue);
    const pinnedBlock = gridBlocks.find((block) => block.cells.includes(pinIndex)) ?? null;
    const salt = next.correctClicks * 131 + next.expected * 17 + clickedValue * 7;
    const blocks = generateGridBlocks(
      next.config.difficulty,
      level,
      gridSeed(level, next.grid, salt),
      gridBlocks,
      pinIndex >= 0 ? pinIndex : null,
    );
    if (blocks === null) return;
    gridBlocks = blocks;
    applyGridBlocks(pinnedBlock === null ? '' : pinnedBlock.cells.join('-'));
  }

  function applyCellValue(button: HTMLButtonElement, value: number): void {
    button.dataset.value = String(value);
    const valueEl = button.querySelector('.sg-cell__value');
    if (valueEl !== null) setText(valueEl, String(value));
    button.setAttribute('aria-label', `数字 ${value}`);
    if (preferences.colorInterference) {
      button.dataset.tint = String(value % cellTints.length);
    } else {
      delete button.dataset.tint;
    }
  }

  function applyCellGeometry(button: HTMLButtonElement, cellLayout: BoardCellLayout): void {
    const center = cellLayout.center;
    const points = cellLayout.points;
    const minX = Math.min(...points.map((point) => point.x));
    const maxX = Math.max(...points.map((point) => point.x));
    const minY = Math.min(...points.map((point) => point.y));
    const maxY = Math.max(...points.map((point) => point.y));
    const width = Math.max(maxX - minX, 1e-6);
    const height = Math.max(maxY - minY, 1e-6);
    button.style.position = 'absolute';
    button.style.left = `${(minX * 100).toFixed(3)}%`;
    button.style.top = `${(minY * 100).toFixed(3)}%`;
    button.style.width = `${(width * 100).toFixed(3)}%`;
    button.style.height = `${(height * 100).toFixed(3)}%`;
    button.style.setProperty('--sg-value-x', `${(((center.x - minX) / width) * 100).toFixed(2)}%`);
    button.style.setProperty('--sg-value-y', `${(((center.y - minY) / height) * 100).toFixed(2)}%`);
    button.style.setProperty(
      '--sg-cell-clip',
      `polygon(${points
        .map(
          (point) =>
            `${(((point.x - minX) / width) * 100).toFixed(2)}% ${(((point.y - minY) / height) * 100).toFixed(2)}%`,
        )
        .join(', ')})`,
    );
  }

  function clearCellFeedback(): void {
    for (const timer of wrongTimers.values()) window.clearTimeout(timer);
    wrongTimers.clear();
    for (const timer of hitTimers.values()) window.clearTimeout(timer);
    hitTimers.clear();
    for (const button of cellButtons) {
      button.classList.remove('sg-cell--wrong', 'sg-cell--hit');
    }
  }

  function cancelIrregularMorph(): void {
    if (morphTimer !== null) window.clearTimeout(morphTimer);
    morphTimer = null;
    morphStepRemainingMs = 0;
    morphStepDeadline = 0;
    morphFocusValue = null;
    morphing = false;
    pendingMorph = null;
    boardEl.classList.remove('sg-board--morph-out', 'sg-board--morph-in');
    root.dataset.irregularMorphing = 'false';
  }

  function scheduleMorphStep(delay: number): void {
    if (morphTimer !== null) return;
    morphStepRemainingMs = Math.max(0, delay);
    morphStepDeadline = env.now() + morphStepRemainingMs;
    morphTimer = window.setTimeout(() => {
      morphTimer = null;
      morphStepRemainingMs = 0;
      morphStepDeadline = 0;
      advanceIrregularMorph();
    }, morphStepRemainingMs);
  }

  function freezeIrregularMorphTimer(): void {
    if (morphTimer === null) return;
    window.clearTimeout(morphTimer);
    morphTimer = null;
    morphStepRemainingMs = Math.max(0, morphStepDeadline - env.now());
    morphStepDeadline = 0;
  }

  function applyMorphLayout(values: readonly number[], layout: BoardLayout): void {
    for (let index = 0; index < cellButtons.length; index += 1) {
      const button = cellButtons[index];
      const cell = layout.cells[index];
      if (!button || !cell) continue;
      button.className = 'sg-cell';
      applyCellValue(button, cell.value);
      applyCellGeometry(button, cell);
    }
    void values;
  }

  function advanceIrregularMorph(): void {
    if (disposed || !morphing || pendingMorph === null) return;
    if (state.phase === 'paused') return;
    if (state.phase !== 'running') {
      cancelIrregularMorph();
      return;
    }
    if (pendingMorph.stage === 'out') {
      applyMorphLayout(pendingMorph.values, pendingMorph.layout);
      pendingMorph.stage = 'in';
      boardEl.classList.remove('sg-board--morph-out');
      boardEl.classList.add('sg-board--morph-in');
      renderTraining();
      scheduleMorphStep(240);
      return;
    }
    morphing = false;
    pendingMorph = null;
    boardEl.classList.remove('sg-board--morph-in');
    root.dataset.irregularMorphing = 'false';
    renderTraining();
    const focusValue = morphFocusValue;
    morphFocusValue = null;
    if (focusValue !== null) {
      const replacement = cellButtons.find(
        (button) => Number(button.dataset.value) === focusValue && !button.disabled,
      );
      if (replacement) replacement.focus({ preventScroll: true });
    }
  }

  function startIrregularMorph(next: typeof state): void {
    if (disposed || morphing) return;
    const level = effectiveIrregularMorphLevel();
    if (level === 'off') return;
    const currentValues = cellButtons.map((button) => Number(button.dataset.value));
    const values = morphRemainingValues(
      currentValues,
      next.expected,
      preferences.irregularMorphSwap,
      env.rng,
    );
    const seed = gridSeed(
      level,
      values,
      next.correctClicks * 131 + next.expected * 17 + Math.floor(env.rng() * 0x7fffffff),
    );
    const layout = generateBoardLayout('irregular', values, seed);
    const active = document.activeElement;
    const focused =
      active instanceof HTMLElement && boardEl.contains(active)
        ? Number(active.dataset.value)
        : Number.NaN;
    morphFocusValue = Number.isFinite(focused) ? focused : null;
    clearCellFeedback();
    morphing = true;
    pendingMorph = { values, layout, stage: 'out' };
    root.dataset.irregularMorphing = 'true';
    boardEl.classList.remove('sg-board--morph-in');
    boardEl.classList.add('sg-board--morph-out');
    boardEl.setAttribute('inert', '');
    for (const button of cellButtons) button.disabled = true;
    scheduleMorphStep(180);
  }

  function resumeIrregularMorphIfNeeded(): void {
    if (!morphing || pendingMorph === null || morphTimer !== null) return;
    scheduleMorphStep(morphStepRemainingMs);
  }

  function todayKey(): string {
    return toDateKey(env.now());
  }

  function currentBucketKey(): BucketKey {
    const config = state.config;
    return config.mode === 'chrono'
      ? chronoKey(config.difficulty)
      : timedKey(config.difficulty, config.timedDuration);
  }

  function renderNotice(): void {
    const parts: string[] = [];
    if (loadMessage !== null) parts.push(loadMessage);
    if (persistenceBlocked) {
      parts.push('本地写入已暂停，以保护原有数据；清除本地数据或重新加载后再试。');
    } else if (saveFailed) {
      parts.push('本地保存失败，当前更改只保留在此页面，请检查浏览器存储空间或权限。');
    }
    if (preferencesSaveFailed) parts.push('界面偏好保存失败，当前仅在本次页面生效。');
    if (actionMessage !== null) parts.push(actionMessage);
    noticeEl.hidden = parts.length === 0;
    setText(noticeEl, parts.join(' '));
  }

  function persist(): void {
    if (persistenceBlocked) {
      renderNotice();
      return;
    }
    const ok = saveData(storage, data);
    saveFailed = !ok;
    renderNotice();
  }

  function clearHint(): void {
    if (hintTimer !== null) {
      window.clearTimeout(hintTimer);
      hintTimer = null;
    }
    hintEl.classList.remove('sg-hint--show');
    setText(hintEl, '');
  }

  function showHint(message: string): void {
    if (hintTimer !== null) window.clearTimeout(hintTimer);
    hintEl.classList.add('sg-hint--show');
    setText(hintEl, message);
    hintTimer = window.setTimeout(() => {
      hintTimer = null;
      if (!disposed) {
        hintEl.classList.remove('sg-hint--show');
        setText(hintEl, '');
      }
    }, 3000);
  }

  function renderTopSummary(): void {
    const key = currentBucketKey();
    const record = data.best[key];
    const mode = state.config.mode;
    const bestText = record === undefined ? '暂无记录' : formatBestValue(record, mode);
    setText(bestNowItem.value, bestText);
    setText(
      currentBestConfigEl,
      `${state.config.difficulty}×${state.config.difficulty} · ${
        mode === 'chrono' ? '正计时' : `倒计时 ${state.config.timedDuration} 秒`
      }`,
    );
    setText(currentBestValueEl, bestText);
    const todayGroups = data.days[todayKey()]?.groups ?? 0;
    const goal = data.settings.dailyGoal;
    setText(
      todayProgressItem.value,
      `${todayGroups}/${goal} 组${todayGroups >= goal ? ' · 今日达标' : todayGroups > 0 ? ' · 已打卡' : ''}`,
    );
    const stats = computeStats(data.days, todayKey());
    setText(streakItem.value, `${stats.currentStreak} 天`);
  }

  function renderTraining(): void {
    const config = state.config;
    const phase = state.phase;
    const activePhase = phase === 'preparing' || phase === 'running' || phase === 'paused';
    root.dataset.phase = phase;
    root.dataset.training = String(activePhase);
    root.dataset.pattern = preferences.pattern;
    root.dataset.difficulty = String(config.difficulty);
    root.dataset.reduceMotion = String(reducedMotionActive());
    root.dataset.showNextHint = String(preferences.showNextHint);
    root.dataset.dimClicked = String(preferences.dimClicked);
    root.dataset.rotationMode = effectiveRotationMode();
    root.dataset.splitMergeLevel = preferences.pattern === 'grid' ? effectiveSplitMergeLevel() : '';
    root.dataset.irregularMorphLevel =
      preferences.pattern === 'irregular' ? effectiveIrregularMorphLevel() : '';
    root.dataset.irregularMorphSwap = String(preferences.irregularMorphSwap);
    if (morphing && state.phase !== 'running' && state.phase !== 'paused') {
      cancelIrregularMorph();
    }
    root.dataset.irregularMorphing = String(morphing);
    const activeBeforeRender = document.activeElement;
    const focusedCellValue =
      activeBeforeRender instanceof HTMLElement && boardEl.contains(activeBeforeRender)
        ? (activeBeforeRender.dataset.value ?? null)
        : null;

    setText(metaDifficultyEl, `${config.difficulty}×${config.difficulty}`);
    setText(metaModeEl, config.mode === 'chrono' ? '正计时' : `倒计时 ${config.timedDuration} 秒`);
    setText(metaTimerLabelEl, config.mode === 'chrono' ? '已用时间' : '剩余时间');
    const shownMs =
      config.mode === 'chrono'
        ? phase === 'finished' && state.result !== null
          ? state.result.totalTimeMs
          : state.totalActiveMs
        : state.timeLeftMs;
    setText(metaTimerValueEl, formatClock(shownMs));

    const totalCells = config.difficulty * config.difficulty;
    const completedCells =
      phase === 'idle'
        ? 0
        : phase === 'finished'
          ? config.mode === 'chrono'
            ? totalCells
            : 0
          : Math.min(totalCells, Math.max(0, state.expected - 1));
    if (preferences.showNextHint || phase === 'finished') {
      targetEl.classList.remove('sg-target--hint-off');
      targetValueEl.hidden = !preferences.showNextHint;
      setText(targetValueEl, phase === 'finished' ? '完成' : String(state.expected));
      setText(targetLabelEl, phase === 'finished' ? '本组已结束' : '下一个数字');
    } else {
      targetEl.classList.add('sg-target--hint-off');
      targetValueEl.hidden = true;
      setText(targetValueEl, String(state.expected));
      setText(
        targetLabelEl,
        completedCells > 0 ? `已找到 ${completedCells}/${totalCells}` : '按 1→N 顺序点击',
      );
    }

    const signature = `${preferences.pattern}:${preferences.colorInterference ? 'c' : 'n'}:${config.difficulty}:${state.grid.join(',')}`;
    let boardRebuilt = false;
    if (signature !== renderedGridSignature) {
      boardRebuilt = true;
      renderedGridSignature = signature;
      cancelIrregularMorph();
      resetBoardRotation();
      for (const timer of wrongTimers.values()) window.clearTimeout(timer);
      wrongTimers.clear();
      for (const timer of hitTimers.values()) window.clearTimeout(timer);
      hitTimers.clear();
      boardEl.textContent = '';
      ringEls = [];
      gridBlockLayer = null;
      gridBlocks = [];
      renderedGridBlocksKey = '';
      boardEl.style.transform = '';
      boardEl.className = `sg-board sg-board--${preferences.pattern}`;
      boardEl.dataset.pattern = preferences.pattern;
      boardEl.style.setProperty('--sg-cols', String(config.difficulty));
      boardEl.style.setProperty('--sg-n', String(state.grid.length));
      const patternLabel =
        preferences.pattern === 'irregular'
          ? '不规则数字盘'
          : preferences.pattern === 'circle'
            ? '圆盘数字盘'
            : '数字方格';
      boardEl.setAttribute(
        'aria-label',
        `${patternLabel}，${config.difficulty}×${config.difficulty}`,
      );
      const layout = generateBoardLayout(preferences.pattern, state.grid);
      const buttons: HTMLButtonElement[] = [];
      if (preferences.pattern === 'grid') {
        gridBlockLayer = createEl('div', 'sg-grid-blocks');
        gridBlockLayer.setAttribute('aria-hidden', 'true');
        boardEl.append(gridBlockLayer);
      }
      const ringGroups =
        preferences.pattern === 'circle' ? new Map<number, HTMLDivElement>() : null;
      for (const [cellIndex, cellLayout] of layout.cells.entries()) {
        const button = createEl('button', 'sg-cell');
        button.type = 'button';
        if (preferences.pattern === 'circle' && cellIndex === 0) {
          button.dataset.circleCenter = 'true';
        }
        button.append(createEl('span', 'sg-cell__value', String(cellLayout.value)));
        applyCellValue(button, cellLayout.value);
        if (preferences.pattern !== 'grid') {
          applyCellGeometry(button, cellLayout);
        }
        if (ringGroups !== null) {
          const ring = cellLayout.ring ?? 0;
          let group = ringGroups.get(ring);
          if (!group) {
            group = createEl('div', 'sg-ring');
            group.dataset.ring = String(ring);
            ringGroups.set(ring, group);
            boardEl.append(group);
          }
          group.append(button);
        } else {
          boardEl.append(button);
        }
        buttons.push(button);
      }
      if (ringGroups !== null) {
        ringEls = Array.from(ringGroups.entries())
          .sort((left, right) => left[0] - right[0])
          .map(([, group]) => group);
      }
      cellButtons = buttons;
      applyBoardRotation();
    }

    if (preferences.pattern === 'grid') {
      const level = effectiveSplitMergeLevel();
      const key = gridBlocksKey(level, config.difficulty);
      if (key !== renderedGridBlocksKey) {
        renderedGridBlocksKey = key;
        if (level === 'off') {
          gridBlocks = [];
        } else {
          const generated = generateGridBlocks(
            config.difficulty,
            level,
            gridSeed(level, state.grid, 0),
          );
          gridBlocks = generated ?? [];
        }
        applyGridBlocks();
      }
    }

    const interactive = phase === 'running' && !morphing;
    if (interactive) boardEl.removeAttribute('inert');
    else boardEl.setAttribute('inert', '');
    for (const button of cellButtons) {
      const value = Number(button.dataset.value);
      button.disabled = !interactive;
      const done = activePhase && value < state.expected;
      button.classList.toggle('sg-cell--done', done && preferences.dimClicked);
      const isTarget =
        interactive &&
        preferences.showNextHint &&
        preferences.colorInterference &&
        value === state.expected;
      button.classList.toggle('sg-cell--target', isTarget);
      const isAccent =
        preferences.colorInterference && !isTarget && Number.isFinite(value) && value % 4 === 0;
      button.classList.toggle('sg-cell--accent', isAccent);
    }
    if (boardRebuilt && focusedCellValue !== null) {
      const replacement = cellButtons.find(
        (button) => button.dataset.value === focusedCellValue && !button.disabled,
      );
      if (replacement) replacement.focus({ preventScroll: true });
      else if (!primaryBtn.disabled) primaryBtn.focus({ preventScroll: true });
    }

    const progressPercent = Math.round((completedCells / totalCells) * 100);
    progressFillEl.style.width = `${progressPercent}%`;
    progressEl.setAttribute('aria-valuemax', String(totalCells));
    progressEl.setAttribute('aria-valuenow', String(completedCells));
    progressEl.setAttribute('aria-valuetext', `${completedCells}/${totalCells}`);
    setText(progressTextEl, `${completedCells}/${totalCells}`);

    let overlayMode: '' | 'preparing' | 'paused' | 'result' = '';
    let overlaySignature = '';
    if (phase === 'preparing') {
      overlayMode = 'preparing';
      overlaySignature = `preparing:${Math.max(1, Math.ceil(state.prepRemainingMs / 1000))}`;
    } else if (phase === 'paused') {
      overlayMode = 'paused';
      overlaySignature = `paused:${
        state.pausedFrom === 'preparing'
          ? Math.max(1, Math.ceil(state.prepRemainingMs / 1000))
          : 'run'
      }`;
    } else if (phase === 'finished') {
      overlayMode = 'result';
      overlaySignature = `result:${state.result?.finishedAt ?? 0}:${state.result?.rounds ?? 0}:${state.result?.totalTimeMs ?? 0}`;
    }
    if (overlayMode === '') {
      overlayEl.hidden = true;
      overlayEl.className = 'sg-overlay';
      if (renderedOverlaySignature !== '') {
        renderedOverlaySignature = '';
        overlayEl.textContent = '';
      }
    } else {
      overlayEl.hidden = false;
      if (overlaySignature !== renderedOverlaySignature) {
        renderedOverlaySignature = overlaySignature;
        overlayEl.className = `sg-overlay sg-overlay--${overlayMode}`;
        overlayEl.replaceChildren();
        if (overlayMode === 'preparing') {
          const label = createEl('span', 'sg-overlay__label', '准备');
          const digit = createEl(
            'strong',
            'sg-overlay__digit',
            String(Math.max(1, Math.ceil(state.prepRemainingMs / 1000))),
          );
          overlayEl.append(label, document.createTextNode(' '), digit);
        } else if (overlayMode === 'paused') {
          const pausedText =
            state.pausedFrom === 'preparing'
              ? `已暂停（准备剩 ${Math.max(1, Math.ceil(state.prepRemainingMs / 1000))} 秒）`
              : '已暂停';
          overlayEl.append(createEl('span', 'sg-overlay__paused', pausedText));
        } else {
          const result = state.result;
          overlayEl.append(
            createEl('strong', 'sg-overlay__title', result?.mode === 'timed' ? '时间到' : '完成！'),
          );
          if (result === null) {
            overlayEl.append(createEl('p', 'sg-overlay__detail', '本组已结束。'));
          } else if (result.mode === 'chrono') {
            overlayEl.append(
              createEl('p', 'sg-overlay__detail', `用时 ${formatMs(result.totalTimeMs)}`),
              createEl('p', 'sg-overlay__sub', `错误 ${result.errors} 次`),
            );
          } else {
            overlayEl.append(
              createEl(
                'p',
                'sg-overlay__detail',
                `${result.rounds} 轮 · 正确率 ${formatPercent(result.accuracy)}`,
              ),
              createEl(
                'p',
                'sg-overlay__sub',
                `平均每轮 ${formatRoundAverage(result.averageRoundTimeMs)}`,
              ),
            );
          }
        }
      }
    }

    let statusText: string;
    switch (phase) {
      case 'idle':
        statusText = '点击「开始」，按 1→N 的顺序依次点击数字。';
        break;
      case 'preparing':
        statusText = '准备中，方格暂时不可点击。';
        break;
      case 'running':
        if (config.mode === 'chrono') {
          statusText = '按 1→N 的顺序依次点击数字。';
        } else {
          statusText = `已完成 ${state.roundRecords.length} 轮，继续加油。`;
        }
        break;
      case 'paused':
        statusText = '已暂停，点击「继续」恢复。';
        break;
      case 'finished': {
        const result = state.result;
        if (result === null) {
          statusText = '本组已结束。';
        } else if (result.mode === 'chrono') {
          statusText = `完成！用时 ${formatMs(result.totalTimeMs)}，错误 ${result.errors} 次。`;
        } else {
          statusText = `时间到：${result.rounds} 轮，正确率 ${formatPercent(result.accuracy)}，平均每轮 ${formatRoundAverage(result.averageRoundTimeMs)}。`;
        }
        break;
      }
    }
    setText(statusEl, statusText);

    let primaryLabel: string;
    let primaryAria: string;
    if (phase === 'idle') {
      primaryLabel = '开始';
      primaryAria = '开始训练';
    } else if (phase === 'preparing') {
      primaryLabel = '取消';
      primaryAria = '取消本次准备（不记成绩）';
    } else if (phase === 'running') {
      primaryLabel = '暂停';
      primaryAria = '暂停训练';
    } else if (phase === 'paused') {
      primaryLabel = '继续';
      primaryAria = '继续训练';
    } else {
      primaryLabel = '再来一组';
      primaryAria = '再来一组';
    }
    setText(primaryBtn, primaryLabel);
    primaryBtn.setAttribute('aria-label', primaryAria);
    endBtn.hidden = !(phase === 'preparing' || phase === 'running' || phase === 'paused');
    endBtn.disabled = endBtn.hidden;
    restartBtn.hidden = !(phase === 'preparing' || phase === 'running' || phase === 'paused');
    restartBtn.disabled = restartBtn.hidden;
    cancelBtn.hidden = true;
    cancelBtn.disabled = true;

    if (state.phase === 'running' && rotationMotionEnabled()) {
      ensureRotationLoop();
    }
    renderTopSummary();
  }

  function renderControls(): void {
    const config = state.config;
    const locked = isSettingsLocked();
    const motionReduced = reducedMotionActive();
    const effectiveMode = effectiveRotationMode();
    const effectiveSpeed = effectiveRotationSpeed();
    const effectiveSplit = effectiveSplitMergeLevel();
    const effectiveMorph = effectiveIrregularMorphLevel();
    modeSelect.value = config.mode;
    difficultySelect.value = String(config.difficulty);
    durationSelect.value = String(config.timedDuration);
    prepSelect.value = String(config.prepSeconds);
    durationField.wrapper.hidden = config.mode !== 'timed';
    patternField.wrapper.classList.toggle('sg-field--wide', config.mode === 'timed');
    patternSelect.value = preferences.pattern;
    colorCheckbox.checked = preferences.colorInterference;
    nextHintCheckbox.checked = preferences.showNextHint;
    dimClickedCheckbox.checked = preferences.dimClicked;
    reduceMotionCheckbox.checked = preferences.reduceMotion;
    const allowedRotationModes: readonly RotationMode[] =
      preferences.pattern === 'circle' ? ['off', 'same', 'reverse'] : [];
    const renderedModes = Array.from(rotationModeSelect.options).map((option) => option.value);
    if (
      renderedModes.length !== allowedRotationModes.length ||
      allowedRotationModes.some((mode, index) => renderedModes[index] !== mode)
    ) {
      rotationModeSelect.replaceChildren(
        ...allowedRotationModes.map((mode) => {
          const option = createEl('option', undefined, rotationModeLabels[mode]);
          option.value = mode;
          return option;
        }),
      );
    }
    rotationModeSelect.value = allowedRotationModes.length > 0 ? effectiveMode : '';
    rotationSelect.value = effectiveSpeed;
    splitMergeSelect.value = effectiveSplit;
    irregularMorphSelect.value = effectiveMorph;
    irregularSwapCheckbox.checked = preferences.irregularMorphSwap;
    rotationModeField.wrapper.hidden = preferences.pattern !== 'circle';
    rotationField.wrapper.hidden = preferences.pattern !== 'circle' || effectiveMode === 'off';
    rotationModeField.wrapper.classList.toggle('sg-field--wide', rotationField.wrapper.hidden);
    splitMergeField.wrapper.hidden = preferences.pattern !== 'grid';
    irregularMorphField.wrapper.hidden = preferences.pattern !== 'irregular';
    irregularMorphField.wrapper.classList.toggle('sg-field--wide', effectiveMorph === 'off');
    irregularSwapLabel.hidden = preferences.pattern !== 'irregular' || effectiveMorph === 'off';
    modeSelect.disabled = locked;
    difficultySelect.disabled = locked;
    durationSelect.disabled = locked;
    prepSelect.disabled = locked;
    patternSelect.disabled = locked;
    colorCheckbox.disabled = locked;
    nextHintCheckbox.disabled = locked;
    dimClickedCheckbox.disabled = locked;
    rotationModeSelect.disabled = locked || motionReduced || preferences.pattern !== 'circle';
    rotationModeSelect.title = motionReduced ? '减少动态效果已开启，取消后恢复原设置' : '';
    rotationSelect.disabled = locked || motionReduced || effectiveMode === 'off';
    rotationSelect.title = motionReduced ? '减少动态效果已开启，取消后恢复原设置' : '';
    splitMergeSelect.disabled = locked || motionReduced;
    splitMergeSelect.title = motionReduced ? '减少动态效果已开启，取消后恢复原设置' : '';
    irregularMorphSelect.disabled = locked || motionReduced;
    irregularMorphSelect.title = motionReduced ? '减少动态效果已开启，取消后恢复原设置' : '';
    irregularSwapCheckbox.disabled = locked || motionReduced || effectiveMorph === 'off';
    irregularSwapCheckbox.title = motionReduced ? '减少动态效果已开启，取消后恢复原设置' : '';
    reduceMotionCheckbox.disabled = locked;
    const matchedLevel = matchInterferenceLevel({
      ...preferences,
      rotationMode: effectiveMode,
      rotationSpeed: effectiveSpeed,
      splitMergeLevel: preferences.pattern === 'grid' ? effectiveSplit : 'off',
      irregularMorphLevel: preferences.pattern === 'irregular' ? effectiveMorph : 'off',
      irregularMorphSwap: preferences.irregularMorphSwap,
    });
    interferenceCustomEl.hidden = matchedLevel !== null;
    for (const button of interferenceButtons) {
      const pressed = matchedLevel !== null && button.dataset.level === matchedLevel;
      button.setAttribute('aria-pressed', String(pressed));
      button.disabled = locked;
    }
    root.dataset.training = String(locked);
    root.dataset.pattern = preferences.pattern;
    root.dataset.difficulty = String(config.difficulty);
    root.dataset.reduceMotion = String(motionReduced);
    root.dataset.showNextHint = String(preferences.showNextHint);
    root.dataset.dimClicked = String(preferences.dimClicked);
    root.dataset.rotationMode = effectiveMode;
    root.dataset.splitMergeLevel = preferences.pattern === 'grid' ? effectiveSplit : '';
    root.dataset.irregularMorphLevel = preferences.pattern === 'irregular' ? effectiveMorph : '';
    root.dataset.irregularMorphSwap = String(preferences.irregularMorphSwap);
    root.dataset.irregularMorphing = String(morphing);
    root.dataset.settingsLocked = String(locked);
    moreLockNoticeEl.hidden = !locked;
    if (!rotationMotionEnabled()) resetBoardRotation();
    goalSelect.value = String(data.settings.dailyGoal);
    makeupCheckbox.checked = data.settings.manualMakeupEnabled;
  }

  function fillAllBestTable(): void {
    allBestBody.textContent = '';
    for (const difficulty of DIFFICULTIES) {
      const chronoRow = createEl('tr');
      const difficultyCell = createEl('td');
      difficultyCell.rowSpan = 1 + TIMED_DURATIONS.length;
      difficultyCell.textContent = `${difficulty}×${difficulty}`;
      const modeCell = createEl('td');
      modeCell.textContent = '正计时';
      const valueCell = createEl('td', 'sg-num');
      valueCell.textContent = formatBestValue(data.best[chronoKey(difficulty)], 'chrono');
      chronoRow.append(difficultyCell, modeCell, valueCell);
      allBestBody.append(chronoRow);

      for (const duration of TIMED_DURATIONS) {
        const row = createEl('tr');
        const labelCell = createEl('td');
        labelCell.textContent = `倒计时 ${duration} 秒`;
        const timedValueCell = createEl('td', 'sg-num');
        timedValueCell.textContent = formatBestValue(
          data.best[timedKey(difficulty, duration)],
          'timed',
        );
        row.append(labelCell, timedValueCell);
        allBestBody.append(row);
      }
    }
  }

  function renderRecent(): void {
    const key = currentBucketKey();
    const config = state.config;
    const label = `${config.difficulty}×${config.difficulty} · ${
      config.mode === 'chrono' ? '正计时' : `倒计时 ${config.timedDuration} 秒`
    }`;
    setText(recentCaptionEl, `当前配置：${label}（最近 10 次，最新在前）`);
    recentListEl.textContent = '';
    const records = data.recent[key] ?? [];
    recentEmptyEl.hidden = records.length > 0;
    for (const item of records) {
      const li = createEl('li');
      const main = createEl(
        'span',
        undefined,
        item.mode === 'chrono'
          ? `${formatMs(item.totalTimeMs)} · 错误 ${item.errors} 次`
          : `${item.rounds} 轮 · 正确率 ${formatPercent(item.accuracy)} · 平均每轮 ${formatRoundAverage(item.averageRoundTimeMs)}`,
      );
      const time = createEl('span', 'sg-recent__time', formatDateTime(item.at));
      li.append(main, time);
      recentListEl.append(li);
    }
  }

  function renderStatsTiles(): void {
    const today = todayKey();
    const todayGroups = data.days[today]?.groups ?? 0;
    const goal = data.settings.dailyGoal;
    const stats = computeStats(data.days, today);
    setText(tileValues.today, `${todayGroups}/${goal} 组`);
    setText(
      tileValues.status,
      todayGroups >= goal ? '今日达标' : todayGroups > 0 ? '今日已打卡' : '今日未打卡',
    );
    setText(tileValues.current, `${stats.currentStreak} 天`);
    setText(tileValues.longest, `${stats.longestStreak} 天`);
    setText(tileValues.maxDay, `${stats.maxGroupsInDay} 组`);
    setText(tileValues.totalDays, `${stats.totalDays} 天`);
    setText(tileValues.totalGroups, `${stats.totalGroups} 组`);
  }

  const dayButtons = new Map<string, HTMLButtonElement>();

  function updateCalendarSelection(): void {
    for (const [date, button] of dayButtons) {
      const selected = date === selectedDate;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    }
  }

  function renderCalendar(): void {
    dayButtons.clear();
    calendarGridEl.textContent = '';
    setText(monthLabelEl, `${calendarYear} 年 ${calendarMonth + 1} 月`);
    const firstWeekday = new Date(calendarYear, calendarMonth, 1).getDay();
    const leading = (firstWeekday + 6) % 7;
    for (let i = 0; i < leading; i += 1) {
      const blank = createEl('div', 'sg-cal__blank');
      blank.setAttribute('aria-hidden', 'true');
      calendarGridEl.append(blank);
    }
    const daysInMonth = new Date(calendarYear, calendarMonth + 1, 0).getDate();
    const today = todayKey();
    for (let day = 1; day <= daysInMonth; day += 1) {
      const date = toDateKey(new Date(calendarYear, calendarMonth, day));
      const groups = data.days[date]?.groups ?? 0;
      const button = createEl('button', 'sg-cal__day');
      button.type = 'button';
      button.classList.add(`sg-cal__day--${intensityForGroups(groups)}`);
      if (date === today) button.classList.add('is-today');
      if (date === selectedDate) button.classList.add('is-selected');
      button.dataset.date = date;
      button.setAttribute('aria-label', `${date}，完成 ${groups} 组`);
      button.setAttribute('aria-pressed', date === selectedDate ? 'true' : 'false');
      button.append(
        createEl('span', undefined, String(day)),
        createEl('span', 'sg-cal__count', groups > 0 ? String(groups) : ''),
      );
      button.addEventListener('click', () => {
        selectedDate = date;
        updateCalendarSelection();
        renderDayDetail();
      });
      calendarGridEl.append(button);
      dayButtons.set(date, button);
    }
  }

  function renderDayDetail(): void {
    dayDetailEl.textContent = '';
    if (selectedDate === null) {
      dayDetailEl.append(createEl('p', 'sg-empty', '点击某个日期查看当天组数与最佳成绩。'));
      return;
    }
    const date = selectedDate;
    const day = data.days[date];
    const groups = day?.groups ?? 0;
    const manualGroups = day?.manualGroups ?? 0;
    const today = todayKey();
    const head = createEl('div', 'sg-day__head');
    const summaryBadge = createEl('span', 'sg-day__summary', `完成 ${groups} 组`);
    summaryBadge.setAttribute('aria-label', `当日总训练组数：完成 ${groups} 组`);
    head.append(
      createEl('p', 'sg-day__title', `${date}${date === today ? '（今天）' : ''}`),
      summaryBadge,
    );
    dayDetailEl.append(head);
    if (manualGroups > 0) {
      dayDetailEl.append(createEl('p', 'sg-day__manual', `含补卡 ${manualGroups} 组`));
    }
    dayDetailEl.append(createEl('h4', 'sg-day__heading', '当日最佳'));

    const groupsList = createEl('ul', 'sg-day__groups');
    for (const difficulty of DIFFICULTIES) {
      const records = createEl('div', 'sg-day__records');
      const chrono = day?.best[chronoKey(difficulty)];
      if (chrono?.mode === 'chrono') {
        const record = createEl('p', 'sg-day__record');
        const value = createEl('span', 'sg-day__record-value');
        value.append(createEl('span', 'sg-day__metric', formatMs(chrono.timeMs)));
        record.append(
          createEl('span', 'sg-day__record-mode', '正计时'),
          document.createTextNode(' '),
          value,
        );
        records.append(record);
      }
      for (const duration of TIMED_DURATIONS) {
        const stored = day?.best[timedKey(difficulty, duration)];
        if (stored?.mode !== 'timed') continue;
        const metrics = [`${stored.rounds} 轮`];
        if (stored.accuracy !== null) metrics.push(`正确率 ${formatPercent(stored.accuracy)}`);
        if (stored.averageRoundTimeMs !== null) {
          metrics.push(`平均 ${formatRoundAverage(stored.averageRoundTimeMs)}`);
        }
        const record = createEl('p', 'sg-day__record');
        const value = createEl('span', 'sg-day__record-value');
        value.append(document.createTextNode('：'));
        for (const [index, metric] of metrics.entries()) {
          if (index > 0) value.append(document.createTextNode(' · '));
          value.append(createEl('span', 'sg-day__metric', metric));
        }
        record.append(createEl('span', 'sg-day__record-mode', `倒计时 ${duration} 秒`), value);
        records.append(record);
      }
      if (records.childElementCount === 0) continue;
      const li = createEl('li', 'sg-day__group');
      li.append(createEl('span', 'sg-day__difficulty', `${difficulty}×${difficulty}`), records);
      groupsList.append(li);
    }

    if (groupsList.childElementCount === 0) {
      dayDetailEl.append(createEl('p', 'sg-day__empty sg-empty', '当日暂无训练记录'));
    } else {
      dayDetailEl.append(groupsList);
    }

    const actions = createEl('div', 'sg-day__actions');
    if (data.settings.manualMakeupEnabled && isValidDateKey(date) && date < today) {
      const makeupBtn = createEl('button', 'sg-btn sg-btn--small sg-day__makeup', '+1 组（补卡）');
      makeupBtn.type = 'button';
      makeupBtn.setAttribute('aria-label', `为 ${date} 补记一组训练`);
      makeupBtn.addEventListener('click', () => {
        const outcome = addManualGroup(data, date, todayKey());
        if (outcome.added) {
          data = outcome.data;
          persist();
          renderAll();
        }
      });
      actions.append(makeupBtn);
    }
    const allBestBtn = createEl('button', 'sg-day__all-best', '查看全部配置最佳');
    allBestBtn.type = 'button';
    allBestBtn.setAttribute('aria-controls', 'sg-all-best');
    allBestBtn.addEventListener('click', () => {
      const wasOpen = allBestDetails.open;
      allBestDetails.open = true;
      if (!wasOpen) programmaticAllBestScroll = true;
      if (typeof allBestSummary.scrollIntoView === 'function') {
        allBestSummary.scrollIntoView({ block: 'start' });
      }
    });
    actions.append(allBestBtn);
    dayDetailEl.append(actions);
  }

  function renderStatistics(): void {
    renderNotice();
    renderStatsTiles();
    fillAllBestTable();
    renderRecent();
    renderCalendar();
    renderDayDetail();
  }

  function renderAll(): void {
    if (disposed) return;
    renderTraining();
    renderControls();
    renderStatistics();
  }

  // State transitions --------------------------------------------------------
  function recordFinished(result: SessionResult): void {
    const summary = applySessionResult(data, result);
    data = summary.data;
    lastResultIsNewBest = summary.isNewBest;
    persist();
    if (summary.isNewBest) showHint('新纪录！已刷新当前最佳。');
  }

  function applyState(next: typeof state): void {
    if (disposed || next === state) return;
    const previous = state;
    state = next;
    if (previous.phase === 'running' && state.phase === 'paused') {
      freezeIrregularMorphTimer();
    }
    if (state.phase === 'finished' && previous.phase !== 'finished' && state.result !== null) {
      recordFinished(state.result);
      renderAll();
    } else {
      renderTraining();
      renderControls();
    }
    if (previous.phase === 'paused' && state.phase === 'running') {
      resumeIrregularMorphIfNeeded();
    }
  }

  function commitAction(action: EngineAction): void {
    if (disposed) return;
    lastTickAt = env.now();
    const next = dispatch(state, action, env);
    lastTickAt = env.now();
    if (next !== state) applyState(next);
    else renderTraining();
  }

  function flushTick(): void {
    if (disposed) return;
    const now = env.now();
    const delta = now - lastTickAt;
    lastTickAt = now;
    if ((state.phase === 'preparing' || state.phase === 'running') && delta > 0) {
      applyState(dispatch(state, { type: 'TICK', deltaMs: delta }, env));
    }
  }

  function performAction(action: EngineAction): void {
    flushTick();
    commitAction(action);
  }

  function performConfigAction(action: EngineAction): void {
    flushTick();
    if (disposed) return;
    lastTickAt = env.now();
    const next = dispatch(state, action, env);
    lastTickAt = env.now();
    data = {
      ...data,
      settings: {
        ...data.settings,
        mode: next.config.mode,
        difficulty: next.config.difficulty,
        timedDuration: next.config.timedDuration,
        prepSeconds: next.config.prepSeconds,
      },
    };
    if (next !== state) applyState(next);
    persist();
    renderAll();
  }

  function flashWrong(value: number): void {
    const button = cellButtons.find((item) => item.dataset.value === String(value));
    if (!button) return;
    const previous = wrongTimers.get(value);
    if (previous !== undefined) window.clearTimeout(previous);
    button.classList.add('sg-cell--wrong');
    const timer = window.setTimeout(() => {
      button.classList.remove('sg-cell--wrong');
      wrongTimers.delete(value);
    }, 380);
    wrongTimers.set(value, timer);
  }

  function flashHit(value: number): void {
    if (preferences.dimClicked) return;
    const button = cellButtons.find((item) => item.dataset.value === String(value));
    if (!button) return;
    const previous = hitTimers.get(value);
    if (previous !== undefined) window.clearTimeout(previous);
    button.classList.add('sg-cell--hit');
    const timer = window.setTimeout(() => {
      button.classList.remove('sg-cell--hit');
      hitTimers.delete(value);
    }, 180);
    hitTimers.set(value, timer);
  }

  function handleBoardClick(event: MouseEvent): void {
    if (morphing) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest<HTMLButtonElement>('button.sg-cell');
    if (!button || button.disabled) return;
    const value = Number(button.dataset.value);
    if (!Number.isFinite(value)) return;
    flushTick();
    if (disposed || state.phase !== 'running') return;
    const beforeSeq = state.clickSeq;
    const beforeRounds = state.roundRecords.length;
    const next = dispatch(state, { type: 'CELL', value }, env);
    if (next === state) return;
    const click = next.lastClick;
    const newClick = click !== null && click.seq !== beforeSeq;
    const correctClick = click !== null && newClick && click.correct;
    if (newClick && !correctClick) flashWrong(value);
    applyState(next);
    // A completed countdown round rebuilds the board immediately; never flash a
    // same-valued cell on the new board for the previous round's click.
    if (correctClick && next.roundRecords.length === beforeRounds) flashHit(value);
    if (correctClick && next.phase === 'running') {
      const roundCompleted = next.roundRecords.length > beforeRounds;
      if (preferences.pattern === 'grid') {
        const level = effectiveSplitMergeLevel();
        const completedNumbers = next.expected - 1;
        if (
          !roundCompleted &&
          level !== 'off' &&
          completedNumbers > 0 &&
          completedNumbers % SPLIT_MERGE_TRIGGER_EVERY[level] === 0
        ) {
          reorganizeGridBlocks(value, next);
        }
      } else if (preferences.pattern === 'irregular') {
        const level = effectiveIrregularMorphLevel();
        const completedNumbers = next.expected - 1;
        if (
          !roundCompleted &&
          level !== 'off' &&
          completedNumbers > 0 &&
          completedNumbers % IRREGULAR_MORPH_TRIGGER_EVERY[level] === 0
        ) {
          startIrregularMorph(next);
        }
      } else if (rotationMotionEnabled() && (roundCompleted || value % 3 === 0)) {
        triggerStepRotation(roundCompleted ? 'round' : 'click');
      }
    }
  }

  function handlePrimaryClick(): void {
    flushTick();
    if (disposed) return;
    resetResetArmed();
    switch (state.phase) {
      case 'idle':
      case 'finished':
        commitAction({ type: 'START' });
        break;
      case 'preparing':
        commitAction({ type: 'CANCEL' });
        break;
      case 'running':
        commitAction({ type: 'PAUSE' });
        break;
      case 'paused':
        commitAction({ type: 'RESUME' });
        break;
    }
  }

  function handleEndClick(): void {
    if (disposed) return;
    flushTick();
    if (disposed) return;
    if (state.phase !== 'preparing' && state.phase !== 'running' && state.phase !== 'paused')
      return;
    resetResetArmed();
    cancelIrregularMorph();
    lastResultIsNewBest = false;
    const next = dispatch(state, { type: 'END' }, env);
    if (next === state) return;
    applyState(next);
    if (next.phase === 'finished' && next.result !== null) {
      const rounds = next.result.rounds;
      const isNewBest = lastResultIsNewBest;
      commitAction({ type: 'RESET' });
      clearHint();
      showHint(
        isNewBest ? `已结束，已结算 ${rounds} 轮，刷新最佳记录。` : `已结束，已结算 ${rounds} 轮。`,
      );
    } else if (next.config.mode === 'timed') {
      clearHint();
      showHint('已结束，未完成完整轮次，成绩未记录。');
    } else {
      clearHint();
      showHint('已结束，本局未完成。');
    }
    resetBoardRotation();
  }

  function handleVisibilityChange(): void {
    if (disposed) return;
    if (document.visibilityState === 'hidden') {
      lastTickAt = env.now();
      if (state.phase === 'preparing' || state.phase === 'running') {
        applyState(dispatch(state, { type: 'HIDDEN' }, env));
      }
    } else {
      lastTickAt = env.now();
    }
  }

  function resetClearArmed(): void {
    clearArmed = false;
    clearBtn.textContent = CLEAR_BUTTON_LABEL;
    if (clearTimer !== null) {
      window.clearTimeout(clearTimer);
      clearTimer = null;
    }
  }

  function resetResetArmed(): void {
    resetArmed = false;
    resetBtn.textContent = '重置';
    resetBtn.classList.remove('is-armed');
    resetBtn.setAttribute('aria-label', '重置当前训练（不删除历史记录）');
    if (resetTimer !== null) {
      window.clearTimeout(resetTimer);
      resetTimer = null;
    }
  }

  function handleResetClick(): void {
    if (disposed) return;
    if (resetArmed) {
      resetResetArmed();
      clearHint();
      cancelIrregularMorph();
      performAction({ type: 'RESET' });
      resetBoardRotation();
      showHint('已重置当前训练，历史记录未受影响。');
      return;
    }
    const activePhase =
      state.phase === 'preparing' || state.phase === 'running' || state.phase === 'paused';
    if (activePhase) {
      if (state.phase === 'preparing' || state.phase === 'running') {
        performAction({ type: 'HIDDEN' });
      }
      resetArmed = true;
      resetBtn.textContent = '确认重置';
      resetBtn.classList.add('is-armed');
      resetBtn.setAttribute('aria-label', '再次点击确认重置当前训练（不删除历史记录）');
      resetTimer = window.setTimeout(() => {
        resetTimer = null;
        if (!disposed) resetResetArmed();
      }, 5000);
      showHint('训练已暂停，再点一次“确认重置”将清空本轮进度与计时。');
      return;
    }
    clearHint();
    cancelIrregularMorph();
    performAction({ type: 'RESET' });
    resetBoardRotation();
    showHint('已重新生成当前盘面，历史记录未受影响。');
  }

  function handleClearClick(): void {
    resetResetArmed();
    if (!clearArmed) {
      clearArmed = true;
      clearBtn.textContent = '再次点击确认清空';
      clearTimer = window.setTimeout(() => {
        clearTimer = null;
        if (!disposed) resetClearArmed();
      }, 5000);
      return;
    }
    resetClearArmed();
    const storageOk = clearData(storage, [PREFERENCES_KEY]);
    data = createDefaultData();
    loadMessage = null;
    if (storageOk) persistenceBlocked = false;
    actionMessage = storageOk ? null : '清空本地旧数据失败，请检查浏览器存储权限。';
    saveFailed = false;
    const now = new Date(env.now());
    calendarYear = now.getFullYear();
    calendarMonth = now.getMonth();
    selectedDate = toDateKey(now);
    state = createInitialState(configFromSettings(data.settings), env.rng);
    lastTickAt = env.now();
    clearHint();
    persist();
    renderAll();
  }

  function handleExportClick(): void {
    actionMessage = null;
    try {
      if (revokeTimer !== null) {
        window.clearTimeout(revokeTimer);
        revokeTimer = null;
        if (pendingExportUrl !== null) URL.revokeObjectURL(pendingExportUrl);
        pendingExportUrl = null;
      }
      const json = exportData(data, new Date(env.now()));
      if (typeof URL.createObjectURL !== 'function') {
        throw new Error('当前环境不支持文件下载');
      }
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      pendingExportUrl = url;
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `schulte-grid-${toDateKey(env.now())}.json`;
      anchor.style.display = 'none';
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      if (revokeTimer !== null) window.clearTimeout(revokeTimer);
      revokeTimer = window.setTimeout(() => {
        revokeTimer = null;
        if (pendingExportUrl !== null) URL.revokeObjectURL(pendingExportUrl);
        pendingExportUrl = null;
      }, 1000);
    } catch (error) {
      actionMessage = `导出失败：${error instanceof Error ? error.message : String(error)}`;
    }
    renderNotice();
  }

  function updatePreferences(next: Preferences): void {
    if (disposed) return;
    if (isSettingsLocked()) {
      renderControls();
      return;
    }
    preferences = normalizePreferencesForPattern(next, next.pattern);
    preferencesSaveFailed = !savePreferences(storage, preferences);
    if (effectiveIrregularMorphLevel() === 'off') cancelIrregularMorph();
    if (!rotationMotionEnabled()) resetBoardRotation();
    renderAll();
  }

  // Event wiring -------------------------------------------------------------
  modeSelect.addEventListener('change', () => {
    if (isSettingsLocked()) {
      renderControls();
      return;
    }
    const mode: Mode = modeSelect.value === 'timed' ? 'timed' : 'chrono';
    performConfigAction({ type: 'SET_MODE', mode });
  });
  difficultySelect.addEventListener('change', () => {
    if (isSettingsLocked()) {
      renderControls();
      return;
    }
    const difficulty = readDifficulty(difficultySelect.value);
    if (difficulty !== null) performConfigAction({ type: 'SET_DIFFICULTY', difficulty });
  });
  durationSelect.addEventListener('change', () => {
    if (isSettingsLocked()) {
      renderControls();
      return;
    }
    const timedDuration = readDuration(durationSelect.value);
    if (timedDuration !== null) {
      performConfigAction({ type: 'SET_TIMED_DURATION', timedDuration });
    }
  });
  prepSelect.addEventListener('change', () => {
    if (isSettingsLocked()) {
      renderControls();
      return;
    }
    const prepSeconds = readPrep(prepSelect.value);
    if (prepSeconds !== null) {
      performConfigAction({ type: 'SET_PREP_SECONDS', prepSeconds });
    }
  });
  patternSelect.addEventListener('change', () => {
    if (isSettingsLocked()) {
      renderControls();
      return;
    }
    const nextPattern = (BOARD_PATTERNS as readonly string[]).includes(patternSelect.value)
      ? (patternSelect.value as BoardPattern)
      : null;
    if (nextPattern !== null) {
      updatePreferences(normalizePreferencesForPattern(preferences, nextPattern));
    }
  });
  for (const button of interferenceButtons) {
    button.addEventListener('click', () => {
      if (isSettingsLocked()) {
        renderControls();
        return;
      }
      const level = button.dataset.level;
      if (level !== undefined && (INTERFERENCE_LEVELS as readonly string[]).includes(level)) {
        updatePreferences(applyInterferencePreset(preferences, level as InterferenceLevel));
      }
    });
  }
  colorCheckbox.addEventListener('change', () => {
    if (isSettingsLocked()) {
      renderControls();
      return;
    }
    updatePreferences({ ...preferences, colorInterference: colorCheckbox.checked });
  });
  nextHintCheckbox.addEventListener('change', () => {
    if (isSettingsLocked()) {
      renderControls();
      return;
    }
    updatePreferences({ ...preferences, showNextHint: nextHintCheckbox.checked });
  });
  dimClickedCheckbox.addEventListener('change', () => {
    if (isSettingsLocked()) {
      renderControls();
      return;
    }
    updatePreferences({ ...preferences, dimClicked: dimClickedCheckbox.checked });
  });
  rotationSelect.addEventListener('change', () => {
    if (isSettingsLocked()) {
      renderControls();
      return;
    }
    const speed = (ROTATION_SPEEDS as readonly string[]).includes(rotationSelect.value)
      ? (rotationSelect.value as RotationSpeed)
      : null;
    if (speed !== null) {
      let next: Preferences = { ...preferences, rotationSpeed: speed };
      if (speed === 'off') {
        next = { ...next, rotationMode: 'off' };
      } else if (preferences.rotationMode === 'off') {
        next = {
          ...next,
          rotationMode: preferences.pattern === 'circle' ? 'same' : 'off',
        };
      }
      updatePreferences(next);
    }
  });
  rotationModeSelect.addEventListener('change', () => {
    if (isSettingsLocked()) {
      renderControls();
      return;
    }
    const allowed: readonly RotationMode[] =
      preferences.pattern === 'circle' ? ['off', 'same', 'reverse'] : [];
    const mode =
      (ROTATION_MODES as readonly string[]).includes(rotationModeSelect.value) &&
      (allowed as readonly string[]).includes(rotationModeSelect.value)
        ? (rotationModeSelect.value as RotationMode)
        : null;
    if (mode !== null) {
      let next: Preferences = { ...preferences, rotationMode: mode };
      if (mode === 'off') {
        next = { ...next, rotationSpeed: 'off' };
      } else if (preferences.rotationSpeed === 'off') {
        next = { ...next, rotationSpeed: 'slow' };
      }
      updatePreferences(next);
    }
  });
  splitMergeSelect.addEventListener('change', () => {
    if (isSettingsLocked()) {
      renderControls();
      return;
    }
    const level = (SPLIT_MERGE_LEVELS as readonly string[]).includes(splitMergeSelect.value)
      ? (splitMergeSelect.value as SplitMergeLevel)
      : null;
    if (level !== null) updatePreferences({ ...preferences, splitMergeLevel: level });
  });
  irregularMorphSelect.addEventListener('change', () => {
    if (isSettingsLocked()) {
      renderControls();
      return;
    }
    const level = (SPLIT_MERGE_LEVELS as readonly string[]).includes(irregularMorphSelect.value)
      ? (irregularMorphSelect.value as SplitMergeLevel)
      : null;
    if (level !== null) updatePreferences({ ...preferences, irregularMorphLevel: level });
  });
  irregularSwapCheckbox.addEventListener('change', () => {
    if (isSettingsLocked()) {
      renderControls();
      return;
    }
    updatePreferences({
      ...preferences,
      irregularMorphSwap: irregularSwapCheckbox.checked,
    });
  });
  reduceMotionCheckbox.addEventListener('change', () => {
    if (isSettingsLocked()) {
      renderControls();
      return;
    }
    updatePreferences({ ...preferences, reduceMotion: reduceMotionCheckbox.checked });
  });
  goalSelect.addEventListener('change', () => {
    const dailyGoal = readDailyGoal(goalSelect.value);
    if (dailyGoal === null) return;
    data = { ...data, settings: { ...data.settings, dailyGoal } };
    persist();
    renderAll();
  });
  makeupCheckbox.addEventListener('change', () => {
    data = {
      ...data,
      settings: { ...data.settings, manualMakeupEnabled: makeupCheckbox.checked },
    };
    persist();
    renderAll();
  });
  boardEl.addEventListener('click', handleBoardClick);
  primaryBtn.addEventListener('click', handlePrimaryClick);
  endBtn.addEventListener('click', handleEndClick);
  restartBtn.addEventListener('click', () => {
    resetResetArmed();
    performAction({ type: 'RESTART' });
  });
  cancelBtn.addEventListener('click', () => {
    resetResetArmed();
    performAction({ type: 'CANCEL' });
  });
  resetBtn.addEventListener('click', handleResetClick);
  exportBtn.addEventListener('click', handleExportClick);
  clearBtn.addEventListener('click', handleClearClick);
  dashboardEl.addEventListener(
    'click',
    (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const summary = target.closest('summary');
      const details = summary?.parentElement;
      if (!(summary instanceof HTMLElement) || !(details instanceof HTMLDetailsElement)) return;
      if (!dashboardEl.contains(details)) return;
      pendingDashboardToggle = { details, summary, scrollTop: dashboardEl.scrollTop };
    },
    true,
  );
  dashboardEl.addEventListener(
    'toggle',
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLDetailsElement) || !dashboardEl.contains(target)) return;
      if (target === allBestDetails && programmaticAllBestScroll) {
        programmaticAllBestScroll = false;
        return;
      }
      const snapshot = pendingDashboardToggle?.details === target ? pendingDashboardToggle : null;
      pendingDashboardToggle = null;
      const savedScrollTop = snapshot ? snapshot.scrollTop : dashboardEl.scrollTop;
      const summary =
        snapshot?.summary ??
        Array.from(target.children).find(
          (child): child is HTMLElement =>
            child instanceof HTMLElement && child.tagName === 'SUMMARY',
        ) ??
        null;
      const restoreScroll = (): void => {
        if (disposed) return;
        const hasLayout = dashboardEl.clientHeight > 0;
        const maxScroll = hasLayout
          ? Math.max(0, dashboardEl.scrollHeight - dashboardEl.clientHeight)
          : Number.POSITIVE_INFINITY;
        let next = Math.min(Math.max(0, savedScrollTop), maxScroll);
        if (hasLayout && summary) {
          const dashboardRect = dashboardEl.getBoundingClientRect();
          const summaryRect = summary.getBoundingClientRect();
          if (summaryRect.height > 0) {
            const top = summaryRect.top - dashboardRect.top;
            const bottom = summaryRect.bottom - dashboardRect.top;
            if (top < 0) next += top;
            else if (bottom > dashboardEl.clientHeight) next += bottom - dashboardEl.clientHeight;
            next = Math.min(Math.max(0, next), maxScroll);
          }
        }
        dashboardEl.scrollTop = next;
      };
      restoreScroll();
      if (dashboardScrollFrame !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(dashboardScrollFrame);
      }
      dashboardScrollFrame = null;
      if (typeof window.requestAnimationFrame === 'function') {
        dashboardScrollFrame = window.requestAnimationFrame(() => {
          dashboardScrollFrame = null;
          restoreScroll();
        });
      }
    },
    true,
  );
  prevMonthBtn.addEventListener('click', () => {
    const date = new Date(calendarYear, calendarMonth - 1, 1);
    calendarYear = date.getFullYear();
    calendarMonth = date.getMonth();
    selectedDate = null;
    renderCalendar();
    renderDayDetail();
  });
  nextMonthBtn.addEventListener('click', () => {
    const date = new Date(calendarYear, calendarMonth + 1, 1);
    calendarYear = date.getFullYear();
    calendarMonth = date.getMonth();
    selectedDate = null;
    renderCalendar();
    renderDayDetail();
  });
  currentMonthBtn.addEventListener('click', () => {
    const date = new Date(env.now());
    calendarYear = date.getFullYear();
    calendarMonth = date.getMonth();
    selectedDate = toDateKey(date);
    renderCalendar();
    renderDayDetail();
  });

  function positionSettingsPopup(): void {
    if (moreContentEl.hidden) return;
    const triggerRect = moreSummaryEl.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    const width = Math.max(0, Math.min(380, viewportWidth - 32));
    const viewportLeft = Math.max(16, Math.min(triggerRect.left, viewportWidth - width - 16));
    const viewportTop = Math.max(8, Math.min(triggerRect.bottom + 8, viewportHeight - 8));
    const availableHeight = Math.max(0, viewportHeight - viewportTop - 8);
    const maxHeight = Math.max(0, Math.min(viewportHeight * 0.7, 520, availableHeight));
    // Fixed descendants are positioned against the viewport (verified in the
    // real DSH host), so use viewport coordinates directly.
    moreContentEl.style.left = `${viewportLeft}px`;
    moreContentEl.style.top = `${viewportTop}px`;
    // Keep the popup inside short viewports while preserving the CSS cap.
    moreContentEl.style.maxHeight = `${maxHeight}px`;
  }

  function closeSettingsPopup(returnFocus = false): void {
    if (!moreDetailsEl.open && moreContentEl.hidden) return;
    const focusWasInside = moreContentEl.contains(document.activeElement);
    moreDetailsEl.open = false;
    moreContentEl.hidden = true;
    moreSummaryEl.setAttribute('aria-expanded', 'false');
    root.dataset.settingsOpen = 'false';
    if (returnFocus || focusWasInside) moreSummaryEl.focus();
  }

  function settingsPopupFocusables(): HTMLElement[] {
    return Array.from(
      moreContentEl.querySelectorAll<HTMLElement>(
        'button, select, input, textarea, a[href], [tabindex]:not([tabindex="-1"])',
      ),
    ).filter(
      (element) =>
        !element.hasAttribute('hidden') &&
        element.closest('[hidden]') === null &&
        !(element instanceof HTMLButtonElement && element.disabled) &&
        !(element instanceof HTMLSelectElement && element.disabled) &&
        !(element instanceof HTMLInputElement && element.disabled),
    );
  }

  function openSettingsPopup(): void {
    moreContentEl.hidden = false;
    moreSummaryEl.setAttribute('aria-expanded', 'true');
    root.dataset.settingsOpen = 'true';
    positionSettingsPopup();
    if (!moreContentEl.contains(document.activeElement)) {
      const [first] = settingsPopupFocusables();
      (first ?? moreContentEl).focus({ preventScroll: true });
    }
  }

  function handleSettingsToggle(): void {
    if (moreDetailsEl.open) openSettingsPopup();
    else closeSettingsPopup();
  }

  function handleSettingsDocumentClick(event: MouseEvent): void {
    if (!moreDetailsEl.open) return;
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (moreDetailsEl.contains(target) || moreContentEl.contains(target)) return;
    closeSettingsPopup();
  }

  function handleSettingsKeyDown(event: KeyboardEvent): void {
    if (!moreDetailsEl.open || moreContentEl.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeSettingsPopup(true);
      return;
    }
    if (event.key !== 'Tab') return;
    const focusables = settingsPopupFocusables();
    const active = document.activeElement;
    if (focusables.length === 0) {
      event.preventDefault();
      moreContentEl.focus({ preventScroll: true });
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (!first || !last) return;
    if (event.shiftKey) {
      if (active === first || active === moreContentEl || !moreContentEl.contains(active)) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      }
    } else if (active === last || active === moreContentEl || !moreContentEl.contains(active)) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  }

  function handleSettingsViewportChange(): void {
    if (moreDetailsEl.open) closeSettingsPopup();
  }

  function handleSettingsDocumentScroll(event: Event): void {
    if (!moreDetailsEl.open) return;
    const target = event.target;
    if (target instanceof Node && moreContentEl.contains(target)) return;
    closeSettingsPopup();
  }

  moreSummaryEl.addEventListener('click', (event) => {
    event.preventDefault();
    if (moreDetailsEl.open) closeSettingsPopup();
    else {
      moreDetailsEl.open = true;
      openSettingsPopup();
    }
  });
  moreDetailsEl.addEventListener('toggle', handleSettingsToggle);
  document.addEventListener('click', handleSettingsDocumentClick, true);
  document.addEventListener('keydown', handleSettingsKeyDown);
  document.addEventListener('scroll', handleSettingsDocumentScroll, true);
  window.addEventListener('resize', handleSettingsViewportChange);
  document.addEventListener('visibilitychange', handleVisibilityChange);

  // Initial paint and timer --------------------------------------------------
  persist();
  renderAll();
  tickTimer = window.setInterval(flushTick, 100);

  return () => {
    if (disposed) return;
    disposed = true;
    if (tickTimer !== null) window.clearInterval(tickTimer);
    tickTimer = null;
    if (hintTimer !== null) window.clearTimeout(hintTimer);
    hintTimer = null;
    if (clearTimer !== null) window.clearTimeout(clearTimer);
    clearTimer = null;
    if (resetTimer !== null) window.clearTimeout(resetTimer);
    resetTimer = null;
    if (revokeTimer !== null) window.clearTimeout(revokeTimer);
    revokeTimer = null;
    if (pendingExportUrl !== null) URL.revokeObjectURL(pendingExportUrl);
    pendingExportUrl = null;
    if (frameHandle !== null && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(frameHandle);
    }
    frameHandle = null;
    if (dashboardScrollFrame !== null && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(dashboardScrollFrame);
    }
    dashboardScrollFrame = null;
    cancelIrregularMorph();
    for (const timer of wrongTimers.values()) window.clearTimeout(timer);
    wrongTimers.clear();
    for (const timer of hitTimers.values()) window.clearTimeout(timer);
    hitTimers.clear();
    document.removeEventListener('click', handleSettingsDocumentClick, true);
    document.removeEventListener('keydown', handleSettingsKeyDown);
    document.removeEventListener('scroll', handleSettingsDocumentScroll, true);
    window.removeEventListener('resize', handleSettingsViewportChange);
    moreDetailsEl.removeEventListener('toggle', handleSettingsToggle);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    boardEl.removeEventListener('click', handleBoardClick);
    root.remove();
    styleEl.remove();
  };
}
