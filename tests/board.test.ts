import { describe, expect, it } from 'vitest';
import {
  BOARD_PATTERNS,
  CIRCLE_ROTATION_MODES,
  IRREGULAR_MORPH_TRIGGER_EVERY,
  ROTATION_MODES,
  ROTATION_DEGREES_PER_SECOND,
  ROTATION_SPEEDS,
  SPLIT_MERGE_LEVELS,
  SPLIT_MERGE_TRIGGER_EVERY,
  generateBoardLayout,
  generateGridBlocks,
  morphRemainingValues,
} from '../src/board';
import type { GridBlock } from '../src/board';

function values(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index + 1);
}

function polygonArea(points: ReadonlyArray<{ x: number; y: number }>): number {
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]!;
    const next = points[(index + 1) % points.length]!;
    sum += current.x * next.y - next.x * current.y;
  }
  return Math.abs(sum) / 2;
}

describe('board geometry', () => {
  it('exports all board, rotation, and speed declarations', () => {
    expect(BOARD_PATTERNS).toEqual(['grid', 'irregular', 'circle']);
    expect(ROTATION_SPEEDS).toEqual(['off', 'slow', 'medium', 'fast']);
    expect(CIRCLE_ROTATION_MODES).toEqual(['off', 'same', 'reverse']);
    expect(ROTATION_MODES).toEqual(['off', 'whole', 'same', 'reverse']);
    expect(SPLIT_MERGE_LEVELS).toEqual(['off', 'low', 'medium', 'high']);
    expect(SPLIT_MERGE_TRIGGER_EVERY).toEqual({ low: 10, medium: 8, high: 5 });
    expect(IRREGULAR_MORPH_TRIGGER_EVERY).toEqual({ low: 8, medium: 5, high: 3 });
    expect(ROTATION_DEGREES_PER_SECOND.off).toBe(0);
    expect(ROTATION_DEGREES_PER_SECOND.fast).toBeGreaterThan(ROTATION_DEGREES_PER_SECOND.medium);
    expect(ROTATION_DEGREES_PER_SECOND.medium).toBeGreaterThan(ROTATION_DEGREES_PER_SECOND.slow);
  });

  it('generates a regular square tiling for grid mode', () => {
    for (const count of [9, 25, 49]) {
      const layout = generateBoardLayout('grid', values(count));
      expect(layout.pattern).toBe('grid');
      expect(layout.cells).toHaveLength(count);
      expect(layout.cells.map((cell) => cell.value).sort((a, b) => a - b)).toEqual(values(count));
      const expectedArea = 1 / count;
      for (const cell of layout.cells) {
        expect(cell.points).toHaveLength(4);
        expect(cell.area).toBeCloseTo(expectedArea, 4);
        for (const point of cell.points) {
          expect(point.x).toBeGreaterThanOrEqual(0);
          expect(point.x).toBeLessThanOrEqual(1);
          expect(point.y).toBeGreaterThanOrEqual(0);
          expect(point.y).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('splits irregular boards into polygonal cells inside a square-like boundary', () => {
    for (const count of [9, 25, 49]) {
      const layout = generateBoardLayout('irregular', values(count), 1234 + count);
      expect(layout.pattern).toBe('irregular');
      expect(layout.cells).toHaveLength(count);
      expect(layout.cells.map((cell) => cell.value).sort((a, b) => a - b)).toEqual(values(count));
      let totalArea = 0;
      const areas: number[] = [];
      let minX = 1;
      let maxX = 0;
      let minY = 1;
      let maxY = 0;
      for (const cell of layout.cells) {
        expect(cell.points.length).toBeGreaterThanOrEqual(3);
        expect(cell.area).toBeGreaterThan(0);
        expect(cell.area).toBeCloseTo(polygonArea(cell.points), 4);
        totalArea += cell.area;
        areas.push(cell.area);
        for (const point of cell.points) {
          expect(point.x).toBeGreaterThanOrEqual(0);
          expect(point.x).toBeLessThanOrEqual(1);
          expect(point.y).toBeGreaterThanOrEqual(0);
          expect(point.y).toBeLessThanOrEqual(1);
          minX = Math.min(minX, point.x);
          maxX = Math.max(maxX, point.x);
          minY = Math.min(minY, point.y);
          maxY = Math.max(maxY, point.y);
        }
      }
      expect(totalArea).toBeGreaterThan(0.85);
      expect(totalArea).toBeLessThan(0.95);
      expect(maxX - minX).toBeGreaterThan(0.85);
      expect(maxY - minY).toBeGreaterThan(0.85);
      // At least some blocks should have noticeably different sizes.
      expect(Math.max(...areas) / Math.min(...areas)).toBeGreaterThan(1.3);
    }
  });

  it('generates concentric circular ring slices', () => {
    for (const count of [9, 25, 49]) {
      const layout = generateBoardLayout('circle', values(count), 7788);
      expect(layout.pattern).toBe('circle');
      expect(layout.cells).toHaveLength(count);
      expect(layout.cells.map((cell) => cell.value).sort((a, b) => a - b)).toEqual(values(count));
      let totalArea = 0;
      let maxRadius = 0;
      const ringAreas: number[] = [];
      for (const cell of layout.cells) {
        expect(cell.points.length).toBeGreaterThanOrEqual(8);
        expect(cell.area).toBeGreaterThan(0);
        totalArea += cell.area;
        ringAreas.push(cell.area);
        for (const point of cell.points) {
          const radius = Math.hypot(point.x - 0.5, point.y - 0.5);
          maxRadius = Math.max(maxRadius, radius);
          expect(radius).toBeLessThanOrEqual(0.49);
        }
      }
      expect(maxRadius).toBeGreaterThan(0.45);
      expect(totalArea).toBeCloseTo(Math.PI * 0.485 * 0.485, 2);
      const centerCell = layout.cells[0]!;
      expect(centerCell.ring).toBe(0);
      const centerRadius =
        centerCell.points.reduce(
          (sum, point) => sum + Math.hypot(point.x - 0.5, point.y - 0.5),
          0,
        ) / centerCell.points.length;
      expect(centerRadius / 0.485).toBeGreaterThanOrEqual(0.22);
      expect(centerRadius / 0.485).toBeLessThanOrEqual(0.25);
      // Outer ring cells should stay similar in size; tiny slivers would make
      // numbers unreadable on a narrow phone panel.
      const outerAreas = ringAreas.slice(1);
      expect(Math.max(...outerAreas) / Math.min(...outerAreas)).toBeLessThan(1.5);
      const rings = new Set(layout.cells.map((cell) => cell.ring));
      expect(rings.size).toBe(Math.ceil((Math.sqrt(count) - 1) / 2) + 1);
      expect(Math.min(...Array.from(rings, (ring) => ring ?? -1))).toBe(0);
    }
  });

  it('is deterministic for a given seed and varies when the seed changes', () => {
    const first = generateBoardLayout('irregular', values(25), 42);
    const second = generateBoardLayout('irregular', values(25), 42);
    const third = generateBoardLayout('irregular', values(25), 43);
    expect(second).toEqual(first);
    expect(third.cells[0]?.points).not.toEqual(first.cells[0]?.points);

    const firstCircle = generateBoardLayout('circle', values(25), 42);
    const secondCircle = generateBoardLayout('circle', values(25), 42);
    const thirdCircle = generateBoardLayout('circle', values(25), 43);
    expect(secondCircle).toEqual(firstCircle);
    expect(thirdCircle.cells[0]?.points).not.toEqual(firstCircle.cells[0]?.points);
    expect(generateBoardLayout('grid', values(25), 1)).toEqual(
      generateBoardLayout('grid', values(25), 2),
    );
  });

  it('returns an empty layout for empty values', () => {
    for (const pattern of BOARD_PATTERNS) {
      expect(generateBoardLayout(pattern, [], 1)).toEqual({ pattern, cells: [] });
    }
  });

  it('tiles grid boards with orthogonal blocks while keeping the block count stable', () => {
    for (const size of [3, 5, 7]) {
      const total = size * size;
      const expectedBlocks = Math.ceil(total / 2);
      for (const level of SPLIT_MERGE_LEVELS) {
        for (let seed = 1; seed <= 8; seed += 1) {
          const blocks = generateGridBlocks(size, level, seed);
          expect(blocks).not.toBeNull();
          const tiled = blocks as GridBlock[];
          expect(tiled).toHaveLength(level === 'off' ? total : expectedBlocks);
          const covered = tiled.flatMap((block) => block.cells).sort((a, b) => a - b);
          expect(covered).toEqual(Array.from({ length: total }, (_, index) => index));
          for (const block of tiled) {
            expect([1, 2]).toContain(block.rows);
            expect([1, 2]).toContain(block.cols);
            expect(block.rows * block.cols).toBe(block.cells.length);
            for (const cell of block.cells) {
              const row = Math.floor(cell / size);
              const col = cell % size;
              expect(row).toBeGreaterThanOrEqual(block.row);
              expect(row).toBeLessThan(block.row + block.rows);
              expect(col).toBeGreaterThanOrEqual(block.col);
              expect(col).toBeLessThan(block.col + block.cols);
            }
          }
        }
      }
      expect(
        generateGridBlocks(size, 'off', 1)?.every((block) => block.rows === 1 && block.cols === 1),
      ).toBe(true);
    }
  });

  it('preserves the block containing the clicked cell during reorganisation', () => {
    for (const size of [3, 5, 7]) {
      const pinIndex = Math.floor((size * size) / 2);
      for (const level of ['low', 'medium', 'high'] as const) {
        const previous = generateGridBlocks(size, level, 11);
        expect(previous).not.toBeNull();
        const pinned = previous!.find((block) => block.cells.includes(pinIndex));
        expect(pinned).toBeDefined();
        let preserved = false;
        for (let seed = 12; seed < 30 && !preserved; seed += 1) {
          const next = generateGridBlocks(size, level, seed, previous, pinIndex);
          if (next === null) continue;
          expect(next).toHaveLength(Math.ceil((size * size) / 2));
          expect(next.flatMap((block) => block.cells).sort((a, b) => a - b)).toEqual(
            Array.from({ length: size * size }, (_, index) => index),
          );
          const kept = next.find((block) => block.cells.includes(pinIndex));
          expect(kept).toEqual(pinned);
          preserved = true;
        }
        expect(preserved).toBe(true);
      }
    }
  });

  it('redistributes only unclicked irregular values and keeps every number once', () => {
    for (const count of [9, 25, 49]) {
      const input = Array.from({ length: count }, (_, index) => ((index * 17 + 5) % count) + 1);
      for (const expected of [1, 2, Math.floor(count / 2), count]) {
        let seed = 17 + count + expected;
        const random = (): number => {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          return seed / 0x100000000;
        };
        const original = [...input];
        const result = morphRemainingValues(input, expected, true, random);
        expect(input).toEqual(original);
        expect(result).toHaveLength(count);
        expect([...result].sort((a, b) => a - b)).toEqual(
          Array.from({ length: count }, (_, index) => index + 1),
        );
        for (let index = 0; index < count; index += 1) {
          if (input[index]! < expected) expect(result[index]).toBe(input[index]);
          else expect(result[index]).toBeGreaterThanOrEqual(expected);
        }
        const twoRemaining = morphRemainingValues(input, count - 2, true, () => 0);
        expect(twoRemaining).not.toEqual(input);
        expect([...twoRemaining].sort((a, b) => a - b)).toEqual([...input].sort((a, b) => a - b));
        for (let index = 0; index < count; index += 1) {
          if (input[index]! < count - 2) expect(twoRemaining[index]).toBe(input[index]);
          else expect(twoRemaining[index]).toBeGreaterThanOrEqual(count - 2);
        }
        expect(
          twoRemaining.filter((value, index) => value !== input[index]).length,
        ).toBeGreaterThanOrEqual(2);
        const withoutSwap = morphRemainingValues(input, expected, false, random);
        expect(withoutSwap).toEqual(input);
        expect(withoutSwap).not.toBe(input);
      }
    }
  });
});
