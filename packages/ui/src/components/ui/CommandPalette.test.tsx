import { describe, expect, test } from 'bun:test';

import { paletteVisibility } from './paletteScopes';

describe('command palette scopes', () => {
  test('everything shows every result family', () => {
    expect(paletteVisibility('all')).toEqual({ commands: true, files: true, conversations: true });
  });

  test('a narrowed scope shows only its own family', () => {
    expect(paletteVisibility('conversations')).toEqual({ commands: false, files: false, conversations: true });
    expect(paletteVisibility('files')).toEqual({ commands: false, files: true, conversations: false });
    expect(paletteVisibility('commands')).toEqual({ commands: true, files: false, conversations: false });
  });
});
