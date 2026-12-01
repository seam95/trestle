import React from 'react';

import {
  SETTINGS_HELPER_CLASS,
  SettingsFieldRow,
} from '@/components/sections/shared/SettingsSection';
import { Input } from '@/components/ui/input';
import { usePiSettingsLoad } from '@/hooks/usePiSettingsLoad';
import { useI18n } from '@/lib/i18n';
import { formatCommandLineArgs, parseCommandLineArgs } from '@/lib/settings/commandLineArgs';
import { usePiSettingsStore } from '@/stores/usePiSettingsStore';

export const PiRuntimeTerminalFields: React.FC = () => {
  const { t } = useI18n();
  usePiSettingsLoad();
  const settings = usePiSettingsStore((state) => state.settings);
  const status = usePiSettingsStore((state) => state.status);
  const saving = usePiSettingsStore((state) => state.saving);
  const update = usePiSettingsStore((state) => state.update);
  const [shellPathDraft, setShellPathDraft] = React.useState<string | null>(null);
  const [npmCommandDraft, setNpmCommandDraft] = React.useState<string | null>(null);
  const [npmCommandError, setNpmCommandError] = React.useState<string | null>(null);

  const disabled = settings === null || status === 'error' || saving;
  const shellPath = settings?.shellPath ?? '';
  const npmCommand = formatCommandLineArgs(settings?.npmCommand ?? null);

  const saveShellPath = () => {
    if (shellPathDraft === null) return;
    const value = shellPathDraft.trim();
    setShellPathDraft(null);
    if (value === shellPath) return;
    void update({ shellPath: value === '' ? null : value });
  };

  const saveNpmCommand = () => {
    if (npmCommandDraft === null) return;
    const parsed = parseCommandLineArgs(npmCommandDraft);
    if (!parsed.ok) {
      setNpmCommandError(t('settings.pi.runtime.invalidCommand'));
      return;
    }
    setNpmCommandError(null);
    const next = formatCommandLineArgs(parsed.args);
    setNpmCommandDraft(null);
    if (next !== npmCommand) void update({ npmCommand: parsed.args });
  };

  return (
    <>
      <SettingsFieldRow
        label={t('settings.pi.runtime.shellPath')}
        info={t('settings.pi.runtime.shellPathInfo')}
        settingsItem="general.pi-shell-path"
      >
        <Input
          inputSize="compact"
          value={shellPathDraft ?? shellPath}
          placeholder={t('settings.pi.runtime.shellPathPlaceholder')}
          disabled={disabled}
          aria-label={t('settings.pi.runtime.shellPath')}
          onChange={(event) => setShellPathDraft(event.target.value)}
          onBlur={saveShellPath}
        />
      </SettingsFieldRow>
      <SettingsFieldRow
        label={t('settings.pi.runtime.npmCommand')}
        info={t('settings.pi.runtime.npmCommandInfo')}
        description={npmCommandError ?? undefined}
        settingsItem="general.pi-npm-command"
      >
        <Input
          inputSize="compact"
          value={npmCommandDraft ?? npmCommand}
          placeholder={t('settings.pi.runtime.npmCommandPlaceholder')}
          disabled={disabled}
          aria-label={t('settings.pi.runtime.npmCommand')}
          onChange={(event) => {
            setNpmCommandDraft(event.target.value);
            setNpmCommandError(null);
          }}
          onBlur={saveNpmCommand}
        />
      </SettingsFieldRow>
      {status === 'error' ? (
        <p className={SETTINGS_HELPER_CLASS}>{t('settings.pi.loadFailed')}</p>
      ) : null}
    </>
  );
};
