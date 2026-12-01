import { useEffect } from 'react';

import { usePiSettingsStore } from '@/stores/usePiSettingsStore';

export const usePiSettingsLoad = (): void => {
  const status = usePiSettingsStore((state) => state.status);
  const load = usePiSettingsStore((state) => state.load);

  useEffect(() => {
    if (status === 'idle') void load();
  }, [status, load]);
};
