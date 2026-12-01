import React from 'react';

import { SETTINGS_SELECT_ROW_TRIGGER_CLASS, SettingsFieldRow, SettingsSection } from '@/components/sections/shared/SettingsSection';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { HostDefaultModelUpdate } from '@pialo/contracts';
import { reportSettingsSaveState } from '@/lib/persistence';
import { useConfigStore } from '@/stores/useConfigStore';
import { useI18n } from '@/lib/i18n';
import { PermissionDefaultModeField } from './PermissionDefaultModeField';
import { NONE_VALUE, THINKING_LEVELS, defaultModelUpdateFor, defaultThinkingUpdateFor } from './sessionDefaultPicks';

export const DefaultsSettings: React.FC = () => {
  const { t } = useI18n();
  const defaultModel = useConfigStore((state) => state.settingsDefaultModel) ?? '';
  const defaultVariant = useConfigStore((state) => state.settingsDefaultVariant) ?? '';
  const loaded = useConfigStore((state) => state.settingsDefaultsLoaded);
  const unavailable = useConfigStore((state) => state.settingsDefaultsUnavailable);
  const saveSessionDefaults = useConfigStore((state) => state.saveSessionDefaults);
  const providers = useConfigStore((state) => state.providers);
  const [saving, setSaving] = React.useState(false);

  const modelGroups = React.useMemo(() => providers.map((provider) => ({
    id: provider.id,
    label: provider.name,
    models: provider.models.map((model) => ({ value: `${model.providerID}/${model.modelID}`, label: model.name || model.modelID })),
  })).filter((provider) => provider.models.length > 0), [providers]);
  const modelKnown = modelGroups.some((group) => group.models.some((model) => model.value === defaultModel));

  const save = async (update: HostDefaultModelUpdate) => {
    setSaving(true);
    reportSettingsSaveState('saving');
    try {
      await saveSessionDefaults(update);
      reportSettingsSaveState('saved');
    } catch {
      reportSettingsSaveState('error');
    } finally {
      setSaving(false);
    }
  };

  const apply = (update: HostDefaultModelUpdate | null) => {
    if (update) void save(update);
    else reportSettingsSaveState('error');
  };

  const modelValue = defaultModel && !modelKnown ? defaultModel : defaultModel || NONE_VALUE;

  return (
    <SettingsSection
      title={t('settings.pialo.defaults.newSessionsTitle')}
      description={unavailable ? t('settings.pialo.defaults.loadFailed') : undefined}
    >
      <div>
        <SettingsFieldRow
          settingsItem="sessions.default-model"
          label={t('settings.pialo.defaults.field.model')}
          info={defaultModel && !modelKnown ? t('settings.pialo.defaults.field.modelUnavailable') : undefined}
        >
          <Select value={modelValue} onValueChange={(value) => apply(defaultModelUpdateFor(value))} disabled={!loaded || unavailable || saving}>
            <SelectTrigger className={SETTINGS_SELECT_ROW_TRIGGER_CLASS} aria-label={t('settings.pialo.defaults.field.model')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE_VALUE}>{t('settings.pialo.defaults.field.fallbackModelNone')}</SelectItem>
              {!modelKnown && defaultModel ? <SelectItem value={defaultModel}>{defaultModel}</SelectItem> : null}
              {modelGroups.map((group) => (
                <SelectGroup key={group.id}>
                  <SelectLabel>{group.label}</SelectLabel>
                  {group.models.map((model) => (
                    <SelectItem key={model.value} value={model.value}>{model.label}</SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        </SettingsFieldRow>
        <SettingsFieldRow
          settingsItem="sessions.default-model"
          label={t('settings.pialo.defaults.field.defaultThinking')}
        >
          <Select value={defaultVariant || NONE_VALUE} onValueChange={(value) => apply(defaultThinkingUpdateFor(value))} disabled={!loaded || unavailable || saving}>
            <SelectTrigger className={SETTINGS_SELECT_ROW_TRIGGER_CLASS} aria-label={t('settings.pialo.defaults.field.defaultThinking')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE_VALUE}>{t('settings.pialo.defaults.field.thinkingDefault')}</SelectItem>
              {THINKING_LEVELS.map((level) => (
                <SelectItem key={level} value={level}>{level}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsFieldRow>
        <PermissionDefaultModeField />
      </div>
    </SettingsSection>
  );
};

export { SessionCompactionSettings as SessionContextSettings } from './SessionCompactionSettings';
