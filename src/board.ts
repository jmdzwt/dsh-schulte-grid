/**
 * Pure board-layout geometry for the three Schulte board modes.
 *
 * Coordinates are normalized into a unit square (0..1). The UI can render the
 * polygons with CSS clip-path without involving the timing engine or storage.
 */

export type BoardPattern = 'grid' | 'irregular' | 'circle';
export type RotationSpeed = 'off' | 'slow' | 'medium' | 'fast';
export type RotationMode = 'off' | 'whole' | 'same' | 'reverse';
export type CircleRotationMode = Exclude<RotationMode, 'whole'>;
export type InterferenceLevel = 'none' | 'low' | 'medium' | 'high';
export type SplitMergeLevel = 'off' | 'low' | 'medium' | 'high';

export const BOARD_PATTERNS: readonly BoardPattern[] = ['grid', 'irregular', 'circle'];
export const ROTATION_SPEEDS: readonly RotationSpeed[] = ['off', 'slow', 'medium', 'fast'];
export const ROTATION_MODES: readonly RotationMode[] = ['off', 'whole', 'same', 'reverse'];
export const CIRCLE_ROTATION_MODES: readonly CircleRotationMode[] = ['off', 'same', 'reverse'];
export const INTERFERENCE_LEVELS: readonly InterferenceLevel[] = ['none', 'low', 'medium', 'high'];
export const SPLIT_MERGE_LEVELS: readonly SplitMergeLevel[] = ['off', 'low', 'medium', 'high'];

/** Frequency of split/merge reorganisations, measured in completed numbers. */
export const SPLIT_MERGE_TRIGGER_EVERY: Record<Exclude<SplitMergeLevel, 'off'>, number> = {
  low: 10,
  medium: 8,
  high: 5,
};

/** Frequency of irregular-board morphs, measured in completed numbers. */
export const IRREGULAR_MORPH_TRIGGER_EVERY: Record<Exclude<SplitMergeLevel, 'off'>, number> = {
  low: 8,
  medium: 5,
  high: 3,
};

const SPLIT_MERGE_TARGET_QUADS: Record<Exclude<SplitMergeLevel, 'off'>, number> = {
  low: 0,
  medium: 1,
  high: 2,
};

/** Continuous rotation speed in degrees per second. */
export const ROTATION_DEGREES_PER_SECOND: Record<RotationSpeed, number> = {
  off: 0,
  slow: 4,
  medium: 8,
  fast: 16,
};

export interface BoardPoint {
  x: number;
  y: number;
}

export interface BoardCellLayout {
  value: number;
  points: BoardPoint[];
  center: BoardPoint;
  area: number;
  /** Concentric ring index for circle boards: 0 is the centre, then inner → outer. */
  ring?: number;
}

export interface BoardLayout {
  pattern: BoardPattern;
  cells: BoardCellLayout[];
}

/** One orthogonal visual block in a grid board. `cells` are row-major indices. */
export interface GridBlock {
  row: number;
  col: number;
  rows: 1 | 2;
  cols: 1 | 2;
  cells: number[];
}

const CIRCLE_OUTER_RADIUS = 0.485;
/** Keep the centre hub visually compact (22–25% of the outer radius). */
const CIRCLE_CENTER_RADIUS_RATIO = 0.235;
const ARC_STEPS_PER_SECTOR = 6;

function hashText(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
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

/**
 * Redistribute only the numbers that have not been clicked yet. Values below
 * `expected` keep their positions so their completed state stays intact.
 * Returning a fresh array also keeps the engine state immutable.
 */
export function morphRemainingValues(
  values: readonly number[],
  expected: number,
  swap: boolean,
  random: () => number = Math.random,
): number[] {
  const next = [...values];
  if (!swap) return next;
  const remainingIndexes: number[] = [];
  for (let index = 0; index < next.length; index += 1) {
    if (next[index]! >= expected) remainingIndexes.push(index);
  }
  for (let index = remainingIndexes.length - 1; index > 0; index -= 1) {
    const target = Math.min(index, Math.floor(random() * (index + 1)));
    const left = remainingIndexes[index]!;
    const right = remainingIndexes[target]!;
    [next[left], next[right]] = [next[right]!, next[left]!];
  }
  return next;
}

function roundCoordinate(value: number): number {
  return Math.round(value * 1e5) / 1e5;
}

function roundPoint(point: BoardPoint): BoardPoint {
  return { x: roundCoordinate(point.x), y: roundCoordinate(point.y) };
}

function polygonMetrics(points: readonly BoardPoint[]): { center: BoardPoint; area: number } {
  if (points.length === 0) return { center: { x: 0.5, y: 0.5 }, area: 0 };
  let crossSum = 0;
  let centerX = 0;
  let centerY = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]!;
    const next = points[(index + 1) % points.length]!;
    const cross = current.x * next.y - next.x * current.y;
    crossSum += cross;
    centerX += (current.x + next.x) * cross;
    centerY += (current.y + next.y) * cross;
  }
  const area = Math.abs(crossSum) / 2;
  if (Math.abs(crossSum) < 1e-12) {
    const average = points.reduce((sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y }), {
      x: 0,
      y: 0,
    });
    return {
      center: { x: average.x / points.length, y: average.y / points.length },
      area,
    };
  }
  return {
    center: { x: centerX / (3 * crossSum), y: centerY / (3 * crossSum) },
    area,
  };
}

function makeCell(value: number, rawPoints: readonly BoardPoint[], ring?: number): BoardCellLayout {
  const points = rawPoints.map(roundPoint);
  const { center, area } = polygonMetrics(points);
  const cell: BoardCellLayout = { value, points, center: roundPoint(center), area };
  if (ring !== undefined) cell.ring = ring;
  return cell;
}

function makeRegularPolygon(
  center: BoardPoint,
  radius: number,
  sides: number,
  startAngle = 0,
): BoardPoint[] {
  const points: BoardPoint[] = [];
  for (let index = 0; index < sides; index += 1) {
    const angle = startAngle + (index / sides) * Math.PI * 2;
    points.push({
      x: center.x + Math.cos(angle) * radius,
      y: center.y + Math.sin(angle) * radius,
    });
  }
  return points;
}

function clipHalfPlane(
  polygon: readonly BoardPoint[],
  a: number,
  b: number,
  k: number,
): BoardPoint[] {
  if (polygon.length === 0) return [];
  const result: BoardPoint[] = [];
  const epsilon = 1e-9;
  const valueAt = (point: BoardPoint): number => a * point.x + b * point.y - k;
  for (let index = 0; index < polygon.length; index += 1) {
    const current = polygon[index]!;
    const next = polygon[(index + 1) % polygon.length]!;
    const currentValue = valueAt(current);
    const nextValue = valueAt(next);
    const currentInside = currentValue <= epsilon;
    const nextInside = nextValue <= epsilon;
    if (currentInside && nextInside) {
      result.push(next);
    } else if (currentInside !== nextInside) {
      const denominator = currentValue - nextValue;
      if (Math.abs(denominator) > 1e-15) {
        const t = currentValue / denominator;
        result.push({
          x: current.x + (next.x - current.x) * t,
          y: current.y + (next.y - current.y) * t,
        });
      }
      if (nextInside) result.push(next);
    }
  }
  return result.filter((point, index) => {
    const previous = result[(index + result.length - 1) % result.length]!;
    return Math.hypot(point.x - previous.x, point.y - previous.y) > 1e-8;
  });
}

function clipByConvexPolygon(
  polygon: readonly BoardPoint[],
  boundary: readonly BoardPoint[],
): BoardPoint[] {
  let result: BoardPoint[] = [...polygon];
  for (let index = 0; index < boundary.length && result.length >= 3; index += 1) {
    const start = boundary[index]!;
    const end = boundary[(index + 1) % boundary.length]!;
    const edgeX = end.x - start.x;
    const edgeY = end.y - start.y;
    // For a counter-clockwise boundary the interior is to the left of every
    // directed edge: cross(edge, point - start) >= 0.
    result = clipHalfPlane(result, edgeY, -edgeX, edgeY * start.x - edgeX * start.y);
  }
  return result;
}

function gridLayout(values: readonly number[]): BoardLayout {
  const count = values.length;
  const size = Math.max(1, Math.round(Math.sqrt(count)));
  const cells: BoardCellLayout[] = [];
  for (let index = 0; index < count; index += 1) {
    const row = Math.floor(index / size);
    const column = index % size;
    const left = column / size;
    const top = row / size;
    const right = (column + 1) / size;
    const bottom = (row + 1) / size;
    cells.push(
      makeCell(values[index]!, [
        { x: left, y: top },
        { x: right, y: top },
        { x: right, y: bottom },
        { x: left, y: bottom },
      ]),
    );
  }
  return { pattern: 'grid', cells };
}

function irregularLayout(values: readonly number[], random: () => number): BoardLayout {
  const count = values.length;
  // Clip to a square-ish octagon (not a disc) so this mode stays visually distinct
  // from the concentric circular board. Jittered grid seeds make the Voronoi cells
  // vary in size while keeping every number comfortably clickable.
  const boundary: BoardPoint[] = [
    { x: 0.08, y: 0.02 },
    { x: 0.92, y: 0.02 },
    { x: 0.98, y: 0.08 },
    { x: 0.98, y: 0.92 },
    { x: 0.92, y: 0.98 },
    { x: 0.08, y: 0.98 },
    { x: 0.02, y: 0.92 },
    { x: 0.02, y: 0.08 },
  ];
  const cols = Math.max(1, Math.round(Math.sqrt(count)));
  const step = 0.96 / cols;
  const sites: BoardPoint[] = [];
  for (let index = 0; index < count; index += 1) {
    const col = index % cols;
    const row = Math.floor(index / cols);
    sites.push({
      x: 0.02 + (col + 0.5 + (random() - 0.5) * 0.68) * step,
      y: 0.02 + (row + 0.5 + (random() - 0.5) * 0.68) * step,
    });
  }

  const cells: BoardCellLayout[] = [];
  for (let index = 0; index < count; index += 1) {
    const site = sites[index]!;
    let polygon: BoardPoint[] = [...boundary];
    for (let otherIndex = 0; otherIndex < count && polygon.length >= 3; otherIndex += 1) {
      if (otherIndex === index) continue;
      const other = sites[otherIndex]!;
      const dx = other.x - site.x;
      const dy = other.y - site.y;
      const distanceSquared =
        other.x * other.x + other.y * other.y - (site.x * site.x + site.y * site.y);
      polygon = clipHalfPlane(polygon, dx, dy, distanceSquared / 2);
    }
    polygon = clipByConvexPolygon(polygon, boundary);
    const cell = makeCell(values[index]!, polygon.length >= 3 ? polygon : [site]);
    if (cell.area < 1e-7) {
      const fallback = makeRegularPolygon(site, 0.012, 8);
      cells.push({
        value: values[index]!,
        points: fallback.map(roundPoint),
        center: roundPoint(site),
        area: polygonMetrics(fallback).area,
      });
    } else {
      cells.push(cell);
    }
  }
  return { pattern: 'irregular', cells };
}

function makeCircleArc(
  center: BoardPoint,
  radius: number,
  startAngle: number,
  endAngle: number,
  steps: number,
): BoardPoint[] {
  const points: BoardPoint[] = [];
  for (let index = 0; index <= steps; index += 1) {
    const angle = startAngle + ((endAngle - startAngle) * index) / steps;
    points.push({
      x: center.x + Math.cos(angle) * radius,
      y: center.y + Math.sin(angle) * radius,
    });
  }
  return points;
}

function circleLayout(values: readonly number[], random: () => number): BoardLayout {
  const count = values.length;
  const side = Math.sqrt(count);
  if (count < 9 || Math.round(side) !== side) return gridLayout(values);
  // Use as many rings as the board density needs, then split each ring into
  // roughly equal-width arc cells. Increasing sector counts toward the rim
  // keeps every number readable instead of squeezing fixed 8-way wedges into
  // the tiny inner rings of a 7x7 board.
  const rings = Math.max(1, Math.ceil((side - 1) / 2));
  const center = { x: 0.5, y: 0.5 };
  const centerRadius = CIRCLE_OUTER_RADIUS * CIRCLE_CENTER_RADIUS_RATIO;
  const radii: number[] = [centerRadius];
  for (let ring = 1; ring <= rings; ring += 1) {
    radii.push(centerRadius + ((CIRCLE_OUTER_RADIUS - centerRadius) * ring) / rings);
  }
  const ringMids: number[] = [];
  for (let ring = 0; ring < rings; ring += 1) {
    ringMids.push((radii[ring]! + radii[ring + 1]!) / 2);
  }
  const midSum = ringMids.reduce((sum, radius) => sum + radius, 0);
  const remaining = count - 1;
  const rawCounts = ringMids.map((radius) => (remaining * radius) / midSum);
  const sectorCounts = rawCounts.map((raw) => Math.max(3, Math.floor(raw)));
  let assigned = sectorCounts.reduce((sum, value) => sum + value, 0);
  const fractional = rawCounts
    .map((raw, index) => ({ index, fraction: raw - Math.floor(raw) }))
    .sort((a, b) => b.fraction - a.fraction);
  let cursor = 0;
  while (assigned < remaining) {
    const index = fractional[cursor % fractional.length]!.index;
    sectorCounts[index] = (sectorCounts[index] ?? 0) + 1;
    assigned += 1;
    cursor += 1;
  }
  while (assigned > remaining) {
    // Never shrink a ring below its minimum; this branch is only defensive
    // for unusual counts where the floors overshoot.
    const index = sectorCounts.indexOf(Math.max(...sectorCounts));
    if (index < 0 || sectorCounts[index]! <= 3) break;
    sectorCounts[index] = (sectorCounts[index] ?? 0) - 1;
    assigned -= 1;
  }
  const angleOffset = random() * Math.PI * 2;
  const cells: BoardCellLayout[] = [];
  let valueIndex = 0;
  const centerPoints = makeCircleArc(
    center,
    centerRadius,
    angleOffset,
    angleOffset + Math.PI * 2,
    rings * 8 * ARC_STEPS_PER_SECTOR,
  );
  cells.push(makeCell(values[valueIndex]!, centerPoints, 0));
  valueIndex += 1;

  for (let ring = 0; ring < rings; ring += 1) {
    const innerRadius = radii[ring]!;
    const outerRadius = radii[ring + 1]!;
    const sectorCount = sectorCounts[ring]!;
    const ringOffset = angleOffset + (ring % 2 === 1 ? Math.PI / sectorCount : 0);
    const steps = Math.max(2, Math.ceil(ARC_STEPS_PER_SECTOR * (8 / sectorCount)) + 1);
    for (let sector = 0; sector < sectorCount; sector += 1) {
      const start = ringOffset + (sector / sectorCount) * Math.PI * 2;
      const end = ringOffset + ((sector + 1) / sectorCount) * Math.PI * 2;
      const innerArc = makeCircleArc(center, innerRadius, start, end, steps);
      const outerArc = makeCircleArc(center, outerRadius, end, start, steps);
      cells.push(makeCell(values[valueIndex]!, [...innerArc, ...outerArc], ring + 1));
      valueIndex += 1;
    }
  }
  return { pattern: 'circle', cells };
}

/** Stable visual block count for the split/merge interference. */
export function gridBlockCount(size: number): number {
  return Math.ceil((size * size) / 2);
}

function allSingleGridBlocks(size: number): GridBlock[] {
  const blocks: GridBlock[] = [];
  for (let index = 0; index < size * size; index += 1) {
    blocks.push({
      row: Math.floor(index / size),
      col: index % size,
      rows: 1,
      cols: 1,
      cells: [index],
    });
  }
  return blocks;
}

function shuffle<T>(items: T[], random: () => number): T[] {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    const current = items[index]!;
    items[index] = items[swap]!;
    items[swap] = current;
  }
  return items;
}

function shapeSize(rows: 1 | 2, cols: 1 | 2): 1 | 2 | 4 {
  if (rows === 2 && cols === 2) return 4;
  if (rows === 2 || cols === 2) return 2;
  return 1;
}

/**
 * Tile a square grid into orthogonal blocks (1×1, 1×2, 2×1, 2×2). Every
 * returned partition keeps the same visual block count and one cell per
 * number. When a previous partition and pinIndex are supplied, the whole
 * block containing that cell is preserved so a click in progress never moves.
 * Returns null only when the pinned shape makes a valid tiling impossible.
 */
export function generateGridBlocks(
  size: number,
  level: SplitMergeLevel,
  seed = 1,
  previous: readonly GridBlock[] | null = null,
  pinIndex: number | null = null,
): GridBlock[] | null {
  if (!Number.isInteger(size) || size < 1) return [];
  if (level === 'off' || size === 1) return allSingleGridBlocks(Math.max(1, size));

  const total = size * size;
  const blocksTarget = gridBlockCount(size);
  const desiredQuads = SPLIT_MERGE_TARGET_QUADS[level];
  const odd = size % 2 === 1;
  const maxQuads = Math.floor((blocksTarget - (odd ? 1 : 0)) / 3);
  let quads = Math.max(0, Math.min(desiredQuads, maxQuads));
  let singles = odd ? 2 * quads + 1 : 2 * quads;
  let dominoes = blocksTarget - singles - quads;
  if (dominoes < 0) return null;

  const occupied = new Uint8Array(total);
  const blocks: GridBlock[] = [];
  let pinned: GridBlock | null = null;

  if (previous !== null && pinIndex !== null && pinIndex >= 0 && pinIndex < total) {
    const match = previous.find((block) => block.cells.includes(pinIndex)) ?? null;
    if (match !== null) pinned = match;
  }

  if (pinned !== null) {
    const check: GridBlock = {
      row: pinned.row,
      col: pinned.col,
      rows: pinned.rows,
      cols: pinned.cols,
      cells: [...pinned.cells],
    };
    const shapeValid =
      (check.rows === 1 || check.rows === 2) &&
      (check.cols === 1 || check.cols === 2) &&
      check.row >= 0 &&
      check.col >= 0 &&
      check.row + check.rows <= size &&
      check.col + check.cols <= size &&
      check.cells.length === shapeSize(check.rows, check.cols);
    if (!shapeValid) return null;
    for (const cell of check.cells) {
      if (!Number.isInteger(cell) || cell < 0 || cell >= total || occupied[cell] !== 0) {
        return null;
      }
      occupied[cell] = 1;
    }
    const kind = shapeSize(check.rows, check.cols);
    if (kind === 4) quads -= 1;
    else if (kind === 2) dominoes -= 1;
    else singles -= 1;
    if (quads < 0 || dominoes < 0 || singles < 0) return null;
    blocks.push(check);
  }

  const random = seededRandom(hashText(`split:${size}:${level}:${seed}`));
  const failed = new Set<string>();
  const maxExplored = 250000;
  let explored = 0;

  function place(singlesLeft: number, dominoesLeft: number, quadsLeft: number): boolean {
    explored += 1;
    if (explored > maxExplored) return false;
    const index = occupied.indexOf(0);
    if (index === -1) {
      return singlesLeft === 0 && dominoesLeft === 0 && quadsLeft === 0;
    }
    const row = Math.floor(index / size);
    const col = index % size;
    const key = `${singlesLeft},${dominoesLeft},${quadsLeft}:${occupied.join('')}`;
    if (failed.has(key)) return false;

    const candidates: Array<{ rows: 1 | 2; cols: 1 | 2; kind: 1 | 2 | 4 }> = [];
    if (quadsLeft > 0 && row + 1 < size && col + 1 < size) {
      const indices = [index, index + 1, index + size, index + size + 1];
      if (indices.every((cell) => occupied[cell] === 0)) {
        candidates.push({ rows: 2, cols: 2, kind: 4 });
      }
    }
    if (dominoesLeft > 0 && col + 1 < size) {
      if (occupied[index + 1] === 0) {
        candidates.push({ rows: 1, cols: 2, kind: 2 });
      }
    }
    if (dominoesLeft > 0 && row + 1 < size) {
      if (occupied[index + size] === 0) {
        candidates.push({ rows: 2, cols: 1, kind: 2 });
      }
    }
    if (singlesLeft > 0) candidates.push({ rows: 1, cols: 1, kind: 1 });
    shuffle(candidates, random);

    for (const candidate of candidates) {
      const cells: number[] = [];
      for (let rowOffset = 0; rowOffset < candidate.rows; rowOffset += 1) {
        for (let colOffset = 0; colOffset < candidate.cols; colOffset += 1) {
          cells.push((row + rowOffset) * size + (col + colOffset));
        }
      }
      for (const cell of cells) occupied[cell] = 1;
      const nextSingles = singlesLeft - (candidate.kind === 1 ? 1 : 0);
      const nextDominoes = dominoesLeft - (candidate.kind === 2 ? 1 : 0);
      const nextQuads = quadsLeft - (candidate.kind === 4 ? 1 : 0);
      blocks.push({
        row,
        col,
        rows: candidate.rows,
        cols: candidate.cols,
        cells,
      });
      if (place(nextSingles, nextDominoes, nextQuads)) {
        return true;
      }
      blocks.pop();
      for (const cell of cells) occupied[cell] = 0;
    }
    failed.add(key);
    return false;
  }

  const ok = place(singles, dominoes, quads);
  if (!ok) return null;
  return blocks.sort((a, b) => a.row - b.row || a.col - b.col);
}

/**
 * Build the geometry for one visible board. The layout is deterministic for a
 * given pattern + number order (unless a seed is supplied), so repeated timer
 * renders never jump the cells while a round is in progress.
 */
export function generateBoardLayout(
  pattern: BoardPattern,
  values: readonly number[],
  seed?: number,
): BoardLayout {
  if (values.length === 0) return { pattern, cells: [] };
  const random = seededRandom(seed ?? hashText(`${pattern}:${values.join(',')}`));
  switch (pattern) {
    case 'irregular':
      return irregularLayout(values, random);
    case 'circle':
      return circleLayout(values, random);
    default:
      return gridLayout(values);
  }
}
