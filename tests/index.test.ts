import { describe, expect, it, vi } from 'vitest';
import { apply, inject } from '../src/index';
import type { SchulteGridClientContext } from '../src/index';

describe('client plugin entry', () => {
  it('registers the Schulte grid tab through sidebarSuite and returns a working mount', () => {
    const registerTab = vi.fn(
      (_descriptor: Parameters<SchulteGridClientContext['sidebarSuite']['registerTab']>[0]) =>
        vi.fn(),
    );
    const effect = vi.fn((execute: () => (() => void) | void) => {
      execute();
      return vi.fn();
    });
    const slots = {
      inject: vi.fn((_slotName: string, execute: () => (() => void) | void) => {
        execute();
        return vi.fn();
      }),
      register: vi.fn(() => vi.fn()),
    };
    const ctx: SchulteGridClientContext = { effect, sidebarSuite: { registerTab }, slots };

    apply(ctx);

    expect(inject).toEqual(['sidebarSuite', 'slots']);
    expect(effect).toHaveBeenCalledTimes(2);
    expect(registerTab).toHaveBeenCalledTimes(1);
    const descriptor = registerTab.mock.calls[0]?.[0];
    expect(descriptor).toBeDefined();
    if (!descriptor) return;
    expect(descriptor.id).toBe('schulte-grid');
    expect(descriptor.title).toEqual({ zh: '舒尔特方格', en: 'Schulte Grid' });
    expect(descriptor.order).toBe(120);
    expect(descriptor.icon).toContain('<svg');

    const container = document.createElement('div');
    document.body.append(container);
    try {
      const unmount = descriptor.mount(container);
      expect(container.querySelector('.schulte-grid')).not.toBeNull();
      expect(typeof unmount).toBe('function');
      unmount?.();
      expect(container.querySelector('.schulte-grid')).toBeNull();
      expect(container.childElementCount).toBe(0);
    } finally {
      container.remove();
    }
  });

  it('also registers the native panellist entry and main page for DSH 0.4', () => {
    const registerTab = vi.fn(() => vi.fn());
    const effect = vi.fn((execute: () => (() => void) | void) => {
      execute();
      return vi.fn();
    });
    const cleanups: Array<() => void> = [];
    const slots = {
      inject: vi.fn((_slotName: string, execute: () => (() => void) | void) => {
        const dispose = execute();
        if (typeof dispose === 'function') cleanups.push(dispose);
        return vi.fn();
      }),
      register: vi.fn(() => {
        const dispose = vi.fn();
        cleanups.push(dispose);
        return dispose;
      }),
    };
    const ctx: SchulteGridClientContext = { effect, sidebarSuite: { registerTab }, slots };

    apply(ctx);

    expect(slots.inject).toHaveBeenCalledWith('sidebar.panellist', expect.any(Function));
    expect(slots.inject).toHaveBeenCalledWith('main', expect.any(Function));
    expect(slots.register).toHaveBeenCalledTimes(2);
    const firstCall = slots.register.mock.calls[0] as unknown as [Record<string, unknown>, unknown];
    const secondCall = slots.register.mock.calls[1] as unknown as [
      Record<string, unknown>,
      unknown,
    ];
    expect(firstCall[0]).toMatchObject({
      name: 'sidebar.panellist',
      id: 'schulte-grid',
      order: 120,
    });
    expect((firstCall[0]?.label as () => string)()).toBe('舒尔特方格');
    expect(typeof firstCall[1]).toBe('function');
    expect(secondCall[0]).toMatchObject({ name: 'main', key: 'schulte-grid' });
    expect(typeof secondCall[1]).toBe('function');
  });
});
