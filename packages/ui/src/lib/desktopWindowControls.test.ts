import { describe, expect, test } from 'bun:test';

import { getDesktopWindowControlsOrder } from './desktop';

describe('desktop window controls order', () => {
  test('left uses the macOS traffic-light order', () => {
    expect(getDesktopWindowControlsOrder('left')).toEqual(['close', 'minimize', 'maximize']);
  });

  test('right uses the Windows order', () => {
    expect(getDesktopWindowControlsOrder('right')).toEqual(['minimize', 'maximize', 'close']);
  });
});
