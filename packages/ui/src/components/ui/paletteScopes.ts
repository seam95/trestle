export type PaletteScope = 'all' | 'conversations' | 'files' | 'commands';

export interface PaletteVisibility {
  commands: boolean;
  files: boolean;
  conversations: boolean;
}

export function paletteVisibility(scope: PaletteScope): PaletteVisibility {
  return {
    commands: scope === 'all' || scope === 'commands',
    files: scope === 'all' || scope === 'files',
    conversations: scope === 'all' || scope === 'conversations',
  };
}
