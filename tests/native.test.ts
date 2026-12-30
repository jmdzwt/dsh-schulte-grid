import { describe, expect, it } from 'vitest';
import { SchulteGridPage } from '../src/native';

describe('native Schulte Grid page', () => {
  it('fills the fixed-height DSH main slot without adding an outer scrollbar', () => {
    const element = SchulteGridPage() as unknown as {
      args: [string, { className: string; style: Record<string, unknown> }];
    };

    expect(element.args[0]).toBe('div');
    expect(element.args[1].className).toBe('sg-native-page');
    expect(element.args[1].style).toMatchObject({
      width: '100%',
      flex: '1 1 0%',
      height: '100%',
      minHeight: 0,
      overflowX: 'hidden',
      overflowY: 'hidden',
      overscrollBehavior: 'contain',
    });
    expect(element.args[1].style.maxWidth).toBeUndefined();
    expect(element.args[1].style.margin).toBeUndefined();
    expect(element.args[1].style.padding).toBeUndefined();
  });
});
