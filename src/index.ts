import { mountSchulteGrid } from './ui';
import { PANEL_ID, PANEL_LABEL, SchulteGridIcon, SchulteGridPage } from './native';

const ICON =
  '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
  '<rect x="2.5" y="2.5" width="15" height="15" rx="3" stroke="currentColor" stroke-width="1.5"/>' +
  '<path d="M6.5 6.5h2M11.5 6.5h2M6.5 10h2M11.5 10h2M6.5 13.5h2M11.5 13.5h2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
  '</svg>';

export interface SchulteGridClientContext {
  effect(execute: () => (() => void) | void): () => void;
  sidebarSuite: {
    registerTab(descriptor: {
      id: string;
      title: { zh: string; en: string };
      icon: string;
      order: number;
      mount(container: HTMLElement): (() => void) | void;
    }): () => void;
  };
  slots: {
    inject(slotName: string, execute: () => (() => void) | void): () => void;
    register(
      descriptor: {
        name: string;
        id?: string;
        key?: string;
        order?: number;
        label?: () => string;
        inject?: () => Record<string, unknown>;
      },
      component: unknown,
    ): () => void;
  };
}

export const inject = ['sidebarSuite', 'slots'];

export function apply(ctx: SchulteGridClientContext): void {
  ctx.effect(() =>
    ctx.sidebarSuite.registerTab({
      id: PANEL_ID,
      title: { zh: '舒尔特方格', en: 'Schulte Grid' },
      icon: ICON,
      order: 120,
      mount(container) {
        return mountSchulteGrid(container);
      },
    }),
  );

  // DSH 0.4 groups plugin entries natively (sidebar.panellist); sidebar-suite
  // hides its own tab strip there. Register the native entry so the plugin is
  // reachable, while keeping registerTab for hosts without native grouping.
  ctx.effect(() => {
    const disposePanellist = ctx.slots.inject('sidebar.panellist', () =>
      ctx.slots.register(
        {
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 120,
          label: () => PANEL_LABEL,
        },
        SchulteGridIcon,
      ),
    );
    const disposeMain = ctx.slots.inject('main', () =>
      ctx.slots.register(
        {
          name: 'main',
          key: PANEL_ID,
          inject: () => ({}),
        },
        SchulteGridPage,
      ),
    );
    return () => {
      disposeMain();
      disposePanellist();
    };
  });
}
