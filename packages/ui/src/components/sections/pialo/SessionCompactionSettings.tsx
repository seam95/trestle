import React from 'react';

import {
  SETTINGS_FIELDS_STACK_CLASS,
  SETTINGS_HELPER_CLASS,
  SETTINGS_NUMBER_STEPPER_ROW_CLASS,
  SETTINGS_OPTION_STACK_CLASS,
  SettingsCheckboxRow,
  SettingsFieldRow,
  SettingsSection,
} from '@/components/sections/shared/SettingsSection';
import { NumberInput } from '@/components/ui/number-input';
import { usePiSettingsLoad } from '@/hooks/usePiSettingsLoad';
import { useI18n } from '@/lib/i18n';
import { usePiSettingsStore } from '@/stores/usePiSettingsStore';

export const SessionCompactionSettings: React.FC = () => {
  const { t } = useI18n();
  usePiSettingsLoad();
  const settings = usePiSettingsStore((state) => state.settings);
  const status = usePiSettingsStore((state) => state.status);
  const saving = usePiSettingsStore((state) => state.saving);
  const update = usePiSettingsStore((state) => state.update);

  const compaction = settings?.compaction;
  const disabled = settings === null || status === 'error' || saving;
  const valuesDisabled = disabled || compaction?.enabled === false;

  return (
    <SettingsSection
      title={t('settings.pi.compaction.title')}
      description={status === 'error' ? t('settings.pi.loadFailed') : undefined}
      contentClassName="space-y-4"
    >
      <div className={SETTINGS_OPTION_STACK_CLASS}>
        <SettingsCheckboxRow
          checked={compaction?.enabled ?? true}
          onChange={(enabled) => void update({ compaction: { enabled } })}
          label={t('settings.pi.compaction.auto')}
          info={t('settings.pi.compaction.autoInfo')}
          disabled={disabled}
          settingsItem="sessions.compaction-auto"
        />
      </div>
      <div className={SETTINGS_FIELDS_STACK_CLASS}>
        <SettingsFieldRow
          label={t('settings.pi.compaction.buffer')}
          info={t('settings.pi.compaction.bufferInfo')}
          settingsItem="sessions.compaction-buffer"
        >
          <div className={SETTINGS_NUMBER_STEPPER_ROW_CLASS}>
            <NumberInput
              value={compaction?.reserveTokens}
              min={0}
              max={2_000_000}
              step={1024}
              onValueChange={(reserveTokens) => void update({ compaction: { reserveTokens } })}
              disabled={valuesDisabled}
              aria-label={t('settings.pi.compaction.buffer')}
            />
          </div>
        </SettingsFieldRow>
        <SettingsFieldRow
          label={t('settings.pi.compaction.keep')}
          info={t('settings.pi.compaction.keepInfo')}
          settingsItem="sessions.compaction-keep"
        >
          <div className={SETTINGS_NUMBER_STEPPER_ROW_CLASS}>
            <NumberInput
              value={compaction?.keepRecentTokens}
              min={0}
              max={2_000_000}
              step={1024}
              onValueChange={(keepRecentTokens) => void update({ compaction: { keepRecentTokens } })}
              disabled={valuesDisabled}
              aria-label={t('settings.pi.compaction.keep')}
            />
          </div>
        </SettingsFieldRow>
      </div>
      {compaction?.enabled === false ? (
        <p className={SETTINGS_HELPER_CLASS}>{t('settings.pi.compaction.disabledInfo')}</p>
      ) : null}
    </SettingsSection>
  );
};
