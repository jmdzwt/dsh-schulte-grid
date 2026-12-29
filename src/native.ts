import * as React from 'react';
import { mountSchulteGrid } from './ui';

export const PANEL_ID = 'schulte-grid';
export const PANEL_LABEL = '舒尔特方格';

/** Native sidebar entry icon (DSH 0.4+ `sidebar.panellist` slot). */
export function SchulteGridIcon(): React.ReactElement {
  return React.createElement(
    'svg',
    {
      width: 20,
      height: 20,
      viewBox: '0 0 20 20',
      fill: 'none',
      xmlns: 'http://www.w3.org/2000/svg',
      'aria-hidden': true,
    },
    React.createElement('rect', {
      x: 2.5,
      y: 2.5,
      width: 15,
      height: 15,
      rx: 3,
      stroke: 'currentColor',
      strokeWidth: 1.5,
    }),
    React.createElement('path', {
      d: 'M6.5 6.5h2M11.5 6.5h2M6.5 10h2M11.5 10h2M6.5 13.5h2M11.5 13.5h2',
      stroke: 'currentColor',
      strokeWidth: 2,
      strokeLinecap: 'round',
    }),
  );
}

/**
 * Native main-slot page. DSH owns the frame; this component only hands a
 * stable container to the same DOM panel used by the sidebar-suite tab.
 */
export function SchulteGridPage(): React.ReactElement {
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    return mountSchulteGrid(host);
  }, []);
  return React.createElement('div', {
    ref: hostRef,
    className: 'sg-native-page',
    style: {
      width: '100%',
      maxWidth: '1180px',
      margin: '0 auto',
      padding: '16px',
      boxSizing: 'border-box',
      // DSH's native main slot is a fixed-height, overflow-hidden frame.
      // The page itself must own scrolling or content below the fold is clipped.
      flex: '1 1 0%',
      height: '100%',
      minHeight: 0,
      overflowX: 'hidden',
      overflowY: 'auto',
      overscrollBehavior: 'contain',
    },
  });
}
