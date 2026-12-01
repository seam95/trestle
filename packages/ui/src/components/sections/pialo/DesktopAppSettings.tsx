import * as React from 'react';

import { Button } from '@/components/ui/button';
import {
  getDesktopKeepAwake,
  getDesktopLaunchAtLogin,
  getDesktopMinimizeToTray,
  isDesktopLocalOriginActive,
  isDesktopShell,
  restartDesktopApp,
  setDesktopKeepAwake,
  setDesktopLaunchAtLogin,
  setDesktopMinimizeToTray,
} from '@/lib/desktop';
import { useI18n } from '@/lib/i18n';
import { loadDesktopSettings, updateDesktopSettings } from '@/lib/persistence';
import {
  SettingsSection,
  SettingsCheckboxRow,
  SETTINGS_OPTION_STACK_CLASS } from '@/components/sections/shared/SettingsSection';

const SettingsErrorLine: React.FC<{ message: string | null }> = ({ message }) => (
  message ? <p className="typography-micro text-[var(--status-error)]">{message}</p> : null
);

export const DesktopAppSettings: React.FC = () => {
  const { t } = useI18n();
  const isLocalDesktop = isDesktopShell() && isDesktopLocalOriginActive();
  const isLinuxDesktop = isLocalDesktop
    && typeof window !== 'undefined'
    && window.__PIALO_PLATFORM__ === 'linux';
  const [isLoading, setIsLoading] = React.useState(true);
  const [isSaving, setIsSaving] = React.useState(false);
  const [launchAtLoginSupported, setLaunchAtLoginSupported] = React.useState(false);
  const [launchAtLoginEnabled, setLaunchAtLoginEnabled] = React.useState(false);
  const [isSavingLaunchAtLogin, setIsSavingLaunchAtLogin] = React.useState(false);
  const [minimizeToTraySupported, setMinimizeToTraySupported] = React.useState(false);
  const [minimizeToTrayEnabled, setMinimizeToTrayEnabled] = React.useState(false);
  const [isSavingMinimizeToTray, setIsSavingMinimizeToTray] = React.useState(false);
  const [savedLinuxNativeFrame, setSavedLinuxNativeFrame] = React.useState(false);
  const [draftLinuxNativeFrame, setDraftLinuxNativeFrame] = React.useState(false);
  const [keepAwakeSupported, setKeepAwakeSupported] = React.useState(false);
  const [keepAwakeEnabled, setKeepAwakeEnabled] = React.useState(false);
  const [isSavingKeepAwake, setIsSavingKeepAwake] = React.useState(false);
  const [appError, setAppError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!isLinuxDesktop) {
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const data = await loadDesktopSettings();
        if (!data) {
          throw new Error(t('settings.pialo.desktopNetwork.error.loadFailed'));
        }
        if (cancelled) {
          return;
        }
        const linuxNativeFrame = data.desktopLinuxNativeFrame === true;
        setSavedLinuxNativeFrame(linuxNativeFrame);
        setDraftLinuxNativeFrame(linuxNativeFrame);
        setAppError(null);
      } catch (cause) {
        if (!cancelled) {
          setAppError(cause instanceof Error ? cause.message : t('settings.pialo.desktopNetwork.error.loadFailed'));
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isLinuxDesktop, t]);

  React.useEffect(() => {
    if (!isLocalDesktop) {
      setLaunchAtLoginSupported(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      const status = await getDesktopLaunchAtLogin();
      if (cancelled) {
        return;
      }
      setLaunchAtLoginSupported(status?.supported === true);
      setLaunchAtLoginEnabled(status?.enabled === true);
    })();

    return () => {
      cancelled = true;
    };
  }, [isLocalDesktop]);

  React.useEffect(() => {
    if (!isLocalDesktop) {
      setMinimizeToTraySupported(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      const status = await getDesktopMinimizeToTray();
      if (cancelled) {
        return;
      }
      setMinimizeToTraySupported(status?.supported === true);
      setMinimizeToTrayEnabled(status?.enabled === true);
    })();

    return () => {
      cancelled = true;
    };
  }, [isLocalDesktop]);

  React.useEffect(() => {
    if (!isLocalDesktop) {
      setKeepAwakeSupported(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      const status = await getDesktopKeepAwake();
      if (cancelled) {
        return;
      }
      setKeepAwakeSupported(status?.supported === true);
      setKeepAwakeEnabled(status?.enabled === true);
    })();

    return () => {
      cancelled = true;
    };
  }, [isLocalDesktop]);

  const handleLaunchAtLoginToggle = React.useCallback(async () => {
    if (!launchAtLoginSupported || isSavingLaunchAtLogin) {
      return;
    }

    const nextValue = !launchAtLoginEnabled;
    setLaunchAtLoginEnabled(nextValue);
    setIsSavingLaunchAtLogin(true);
    setAppError(null);

    try {
      const status = await setDesktopLaunchAtLogin(nextValue);
      if (!status?.supported) {
        throw new Error(t('settings.pialo.desktopNetwork.error.launchAtLoginUnsupported'));
      }
      setLaunchAtLoginEnabled(status.enabled);
    } catch (cause) {
      setLaunchAtLoginEnabled(!nextValue);
      setAppError(cause instanceof Error ? cause.message : t('settings.pialo.desktopNetwork.error.launchAtLoginSaveFailed'));
    } finally {
      setIsSavingLaunchAtLogin(false);
    }
  }, [isSavingLaunchAtLogin, launchAtLoginEnabled, launchAtLoginSupported, t]);

  const handleMinimizeToTrayToggle = React.useCallback(async () => {
    if (!minimizeToTraySupported || isSavingMinimizeToTray) {
      return;
    }

    const nextValue = !minimizeToTrayEnabled;
    setMinimizeToTrayEnabled(nextValue);
    setIsSavingMinimizeToTray(true);
    setAppError(null);

    try {
      const status = await setDesktopMinimizeToTray(nextValue);
      if (!status) {
        throw new Error(t('settings.pialo.desktopNetwork.error.minimizeToTraySaveFailed'));
      }
      if (!status.supported) {
        throw new Error(t('settings.pialo.desktopNetwork.error.minimizeToTrayUnsupported'));
      }
      setMinimizeToTrayEnabled(status.enabled);
    } catch (cause) {
      setMinimizeToTrayEnabled(!nextValue);
      setAppError(cause instanceof Error ? cause.message : t('settings.pialo.desktopNetwork.error.minimizeToTraySaveFailed'));
    } finally {
      setIsSavingMinimizeToTray(false);
    }
  }, [isSavingMinimizeToTray, minimizeToTrayEnabled, minimizeToTraySupported, t]);

  const handleKeepAwakeToggle = React.useCallback(async () => {
    if (!keepAwakeSupported || isSavingKeepAwake) {
      return;
    }

    const nextValue = !keepAwakeEnabled;
    setKeepAwakeEnabled(nextValue);
    setIsSavingKeepAwake(true);
    setAppError(null);

    try {
      const status = await setDesktopKeepAwake(nextValue);
      if (!status?.supported) {
        throw new Error(t('settings.pialo.desktopNetwork.error.keepAwakeUnsupported'));
      }
      setKeepAwakeEnabled(status.enabled);
    } catch (cause) {
      setKeepAwakeEnabled(!nextValue);
      setAppError(cause instanceof Error ? cause.message : t('settings.pialo.desktopNetwork.error.keepAwakeSaveFailed'));
    } finally {
      setIsSavingKeepAwake(false);
    }
  }, [isSavingKeepAwake, keepAwakeEnabled, keepAwakeSupported, t]);

  const handleSaveAndRestart = React.useCallback(async () => {
    setIsSaving(true);
    setAppError(null);

    try {
      const result = await updateDesktopSettings({ desktopLinuxNativeFrame: draftLinuxNativeFrame });
      if (!result.ok) {
        throw new Error(t('settings.pialo.desktopNetwork.error.saveFailed'));
      }
      setSavedLinuxNativeFrame(draftLinuxNativeFrame);

      const restarted = await restartDesktopApp();
      if (!restarted) {
        throw new Error(t('settings.pialo.desktopNetwork.error.savedRestartFailed'));
      }
    } catch (cause) {
      setAppError(cause instanceof Error ? cause.message : t('settings.pialo.desktopNetwork.error.saveFailed'));
      setIsSaving(false);
    }
  }, [draftLinuxNativeFrame, t]);

  const hasAppSettings = launchAtLoginSupported || isLinuxDesktop || minimizeToTraySupported || keepAwakeSupported;

  if (!hasAppSettings) {
    return null;
  }

  return (
    <SettingsSection title={t('settings.layout.general.desktopApp.title')} contentClassName="space-y-3">
      <div className={SETTINGS_OPTION_STACK_CLASS}>
        {launchAtLoginSupported ? (
          <SettingsCheckboxRow
            settingsItem="sessions.desktop-launch-at-login"
            checked={launchAtLoginEnabled}
            onChange={(checked) => {
              if (checked === launchAtLoginEnabled) return;
              void handleLaunchAtLoginToggle();
            }}
            disabled={isSavingLaunchAtLogin}
            label={t('settings.pialo.desktopNetwork.field.launchAtLogin')}
            info={t('settings.pialo.desktopNetwork.field.launchAtLoginDescription')}
            ariaLabel={t('settings.pialo.desktopNetwork.field.launchAtLoginAria')}
          />
        ) : null}

        {minimizeToTraySupported ? (
          <SettingsCheckboxRow
            settingsItem="sessions.desktop-minimize-to-tray"
            checked={minimizeToTrayEnabled}
            onChange={(checked) => {
              if (checked === minimizeToTrayEnabled) return;
              void handleMinimizeToTrayToggle();
            }}
            disabled={isSavingMinimizeToTray}
            label={t('settings.pialo.desktopNetwork.field.minimizeToTray')}
            info={t('settings.pialo.desktopNetwork.field.minimizeToTrayDescription')}
            ariaLabel={t('settings.pialo.desktopNetwork.field.minimizeToTrayAria')}
          />
        ) : null}

        {keepAwakeSupported ? (
          <SettingsCheckboxRow
            settingsItem="sessions.desktop-keep-awake"
            checked={keepAwakeEnabled}
            onChange={(checked) => {
              if (checked === keepAwakeEnabled) return;
              void handleKeepAwakeToggle();
            }}
            disabled={isSavingKeepAwake}
            label={t('settings.pialo.desktopNetwork.field.keepAwake')}
            info={t('settings.pialo.desktopNetwork.field.keepAwakeDescription')}
            ariaLabel={t('settings.pialo.desktopNetwork.field.keepAwakeAria')}
          />
        ) : null}

        {isLinuxDesktop ? (
          <SettingsCheckboxRow
            settingsItem="sessions.desktop-linux-native-frame"
            checked={draftLinuxNativeFrame}
            onChange={setDraftLinuxNativeFrame}
            disabled={isLoading || isSaving}
            label={t('settings.pialo.desktopNetwork.field.linuxNativeFrame')}
            info={t('settings.pialo.desktopNetwork.field.linuxNativeFrameDescription')}
            ariaLabel={t('settings.pialo.desktopNetwork.field.linuxNativeFrame')}
          />
        ) : null}
      </div>

      <SettingsErrorLine message={appError} />

      {isLinuxDesktop ? (
        <Button
          type="button"
          size="xs"
          onClick={handleSaveAndRestart}
          disabled={isLoading || isSaving || draftLinuxNativeFrame === savedLinuxNativeFrame}
          className="!font-normal"
        >
          {isSaving ? t('settings.common.actions.saving') : t('settings.pialo.desktopNetwork.actions.saveAndRestart')}
        </Button>
      ) : null}
    </SettingsSection>
  );
};
