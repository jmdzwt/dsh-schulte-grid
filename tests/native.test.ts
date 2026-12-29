import { describe, expect, it } from 'vitest';
import { SchulteGridPage } from '../src/native';

describe('native Schulte Grid page', () => {
  it('owns vertical scrolling inside the fixed-height DSH main slot', () => {
    const element = SchulteGridPage() as unknown as {
      args: [string, { className: string; style: Record<string, unknown> }];
    };

    expect(element.args[0]).toBe('div');
    expect(element.args[1].className).toBe('sg-native-page');
    expect(element.args[1].style).toMatchObject({
      maxWidth: '1180px',
      flex: '1 1 0%',
      height: '100%',
      minHeight: 0,
      overflowX: 'hidden',
      overflowY: 'auto',
      overscrollBehavior: 'contain',
    });
  });
});
