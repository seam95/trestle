import * as React from 'react';

import { isDesktopLocalOriginActive, isDesktopShell } from '@/lib/desktop';
import {
  getRendererDiagnosticsSettings,
  type RendererDiagnosticsSettings,
} from '@/lib/desktopRendererDiagnostics';
import { useI18n } from '@/lib/i18n';
import { subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';

export type RendererDiagnosticsSettingsState = {
  available: boolean;
  settings: RendererDiagnosticsSettings | null;
  error: string | null;
  setSettings: React.Dispatch<React.SetStateAction<RendererDiagnosticsSettings | null>>;
  setError: React.Dispatch<React.SetStateAction<string | null>>;
};

export const useRendererDiagnosticsSettings = (): RendererDiagnosticsSettingsState => {
  const { t } = useI18n();
  const [available, setAvailable] = React.useState(() => isDesktopShell() && isDesktopLocalOriginActive());
  const [settings, setSettings] = React.useState<RendererDiagnosticsSettings | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const refresh = React.useCallback(async () => {
    const next = await getRendererDiagnosticsSettings();
    setSettings(next);
    setError(next === null ? t('settings.pialo.rendererDiagnostics.error.loadFailed') : null);
  }, [t]);

  React.useEffect(() => subscribeRuntimeEndpointChanged(() => {
    const next = isDesktopShell() && isDesktopLocalOriginActive();
    setAvailable(next);
    if (next) return;
    setSettings(null);
    setError(null);
  }), []);

  React.useEffect(() => {
    if (available) void refresh();
  }, [available, refresh]);

  return { available, settings, error, setSettings, setError };
};
