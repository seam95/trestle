import React from 'react';

import type { PiTransportSetting } from '@pialo/contracts';

import {
  SettingsCheckboxRow,
  SettingsChipGroup,
  SettingsFieldRow,
} from '@/components/sections/shared/SettingsSection';
import { NumberInput } from '@/components/ui/number-input';
import { usePiSettingsLoad } from '@/hooks/usePiSettingsLoad';
import { useI18n } from '@/lib/i18n';
import { usePiSettingsStore } from '@/stores/usePiSettingsStore';

export const PiHostSettingsFields: React.FC = () => {
  const { t } = useI18n();
  usePiSettingsLoad();
  const settings = usePiSettingsStore((state) => state.settings);
  const status = usePiSettingsStore((state) => state.status);
  const saving = usePiSettingsStore((state) => state.saving);
  const update = usePiSettingsStore((state) => state.update);

  const disabled = settings === null || status === 'error' || saving;
  const retryDisabled = disabled || settings?.retry.enabled === false;
  const transportOptions: Array<{ value: PiTransportSetting; label: string; disabled: boolean }> = [
    { value: 'auto', label: t('settings.pi.transport.auto'), disabled },
    { value: 'sse', label: t('settings.pi.transport.sse'), disabled },
    { value: 'websocket', label: t('settings.pi.transport.websocket'), disabled },
    { value: 'websocket-cached', label: t('settings.pi.transport.websocketCached'), disabled },
  ];

  return (
    <div className="flex flex-col gap-3 pt-1">
      {status === 'error' ? (
        <p className="typography-meta text-destructive">{t('settings.pi.loadFailed')}</p>
      ) : null}
      <SettingsFieldRow
        label={t('settings.pi.transport.label')}
        info={t('settings.pi.transport.info')}
        settingsItem="providers.transport"
      >
        <SettingsChipGroup
          value={settings?.transport ?? 'auto'}
          options={transportOptions}
          onChange={(value) => void update({ transport: value })}
          aria-label={t('settings.pi.transport.label')}
        />
      </SettingsFieldRow>
      <SettingsCheckboxRow
        checked={settings?.retry.enabled ?? true}
        onChange={(enabled) => void update({ retry: { enabled } })}
        label={t('settings.pi.retry.enabled')}
        info={t('settings.pi.retry.enabledInfo')}
        disabled={disabled}
        settingsItem="providers.retry-enabled"
      />
      <SettingsFieldRow
        label={t('settings.pi.retry.maxRetries')}
        info={t('settings.pi.retry.maxRetriesInfo')}
        settingsItem="providers.retry-max-retries"
      >
        <NumberInput
          value={settings?.retry.maxRetries}
          min={0}
          max={20}
          onValueChange={(maxRetries) => void update({ retry: { maxRetries } })}
          disabled={retryDisabled}
          aria-label={t('settings.pi.retry.maxRetries')}
        />
      </SettingsFieldRow>
    </div>
  );
};
