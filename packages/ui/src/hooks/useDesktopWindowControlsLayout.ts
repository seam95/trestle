import { useMemo } from 'react';

import { usesFramelessElectronChrome, type DesktopWindowControlsSide } from '@/lib/desktop';

export function useDesktopWindowControlsLayout(): {
  usesFramelessChrome: boolean;
  side: DesktopWindowControlsSide;
} {
  return useMemo(() => ({ usesFramelessChrome: usesFramelessElectronChrome(), side: 'right' }), []);
}
