import React from 'react';

import type { CacheWarmingMode, CustomEndpoint } from '@pialo/contracts';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { EnvironmentVariablesEditor } from '@/components/sections/shared/EnvironmentVariablesEditor';
import { ProviderLoginDialog } from '@/components/sections/shared/ProviderLoginDialog';
import {
  SettingsCardChip,
  SettingsCardPill,
  SettingsCardSearch,
} from '@/components/sections/shared/SettingsCards';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { PiHostSettingsFields } from './PiHostSettingsFields';
import {
  SettingsChipGroup,
  SettingsFieldRow,
  SettingsSection,
  SettingsStackedField,
  SettingsTwoColumn,
} from '@/components/sections/shared/SettingsSection';
import { matchesCapabilityQuery } from '@/components/sections/shared/capabilityQuery';
import { useCustomEndpoints, formatModelConfigs, parseModelConfigs } from '@/hooks/useCustomEndpoints';
import { usePiHostSettings } from '@/hooks/usePiHostSettings';
import { usePiModelsCatalog } from '@/hooks/usePiModelsCatalog';
import { useProviderAuth } from '@/hooks/useProviderAuth';
import { useI18n, type I18nKey } from '@/lib/i18n';

const API_OPTIONS = [
  { value: 'openai-completions', labelKey: 'settings.providers.page.custom.field.protocol.openaiChat' },
  { value: 'openai-responses', labelKey: 'settings.providers.page.custom.field.protocol.openaiResponses' },
  { value: 'anthropic-messages', labelKey: 'settings.providers.page.custom.field.protocol.anthropicMessages' },
] as const;

const CACHE_WARMING_OPTIONS: ReadonlyArray<{ value: CacheWarmingMode; labelKey: I18nKey }> = [
  { value: 'off', labelKey: 'settings.providers.host.cacheWarming.off' },
  { value: 'streaming', labelKey: 'settings.providers.host.cacheWarming.streaming' },
  { value: 'idle', labelKey: 'settings.providers.host.cacheWarming.idle' },
];

const emptyEndpoint = {
  name: '',
  baseUrl: '',
  apiKey: '',
  api: 'openai-completions' as CustomEndpoint['api'],
  models: '',
};

export const ProvidersPage: React.FC = () => {
  const { t } = useI18n();
  const auth = useProviderAuth();
  const endpoints = useCustomEndpoints();
  const catalog = usePiModelsCatalog();
  const host = usePiHostSettings();
  const [selected, setSelected] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState(emptyEndpoint);
  const [editing, setEditing] = React.useState<CustomEndpoint | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [modelQuery, setModelQuery] = React.useState('');

  const startEditing = (endpoint: CustomEndpoint) => {
    setEditing(endpoint);
    setDraft({
      name: endpoint.name,
      baseUrl: endpoint.baseUrl,
      apiKey: '',
      api: endpoint.api,
      models: formatModelConfigs(endpoint.models),
    });
  };

  const saveEndpoint = async () => {
    setSaving(true);
    try {
      const input = {
        name: draft.name.trim(),
        baseUrl: draft.baseUrl.trim(),
        api: draft.api,
        ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {}),
        ...(draft.models.trim() ? { models: parseModelConfigs(draft.models) } : {}),
        ...(editing ? { id: editing.id } : {}),
      };
      const saved = await endpoints.save(input);
      if (saved) {
        setEditing(null);
        setDraft(emptyEndpoint);
        await catalog.refresh();
      }
    } finally {
      setSaving(false);
    }
  };

  const contextOf = (provider: string, id: string) =>
    catalog.context?.models.find((entry) => entry.provider === provider && entry.id === id);

  const fallbackOf = (provider: string, id: string) =>
    catalog.context?.fallbacks.find((entry) => entry.provider === provider && entry.id === id);

  const filteredModels = React.useMemo(
    () => catalog.models.filter((model) => matchesCapabilityQuery(modelQuery, model.name, model.provider, model.id)),
    [catalog.models, modelQuery],
  );

  const protocolLabel = (api: CustomEndpoint['api']) => {
    const match = API_OPTIONS.find((option) => option.value === api);
    return match ? t(match.labelKey) : api;
  };

  const authKindLabel = (kind: string): string | null => {
    if (kind === 'oauth') return t('settings.providers.accounts.method.oauth');
    if (kind === 'api-key') return t('settings.providers.accounts.method.key');
    if (kind === 'env') return t('settings.providers.accounts.environment');
    return null;
  };

  const hostDescription = React.useMemo(() => {
    const agentDir = host.status?.effectiveAgentDir;
    const restartRequired = host.status?.restartRequired;
    if (!agentDir && !restartRequired) return undefined;
    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {agentDir ? (
          <code dir="ltr" className="typography-micro font-mono text-muted-foreground break-all">{agentDir}</code>
        ) : null}
        {restartRequired ? (
          <span className="typography-meta text-[var(--status-warning)]">
            {t('settings.environment.user.restartNote')}
          </span>
        ) : null}
      </div>
    );
  }, [host.status?.effectiveAgentDir, host.status?.restartRequired, t]);

  const cacheWarmingOptions = React.useMemo(
    () => CACHE_WARMING_OPTIONS.map((option) => ({ value: option.value, label: t(option.labelKey) })),
    [t],
  );

  return (
    <SettingsPageLayout title={t('settings.page.providers.title')} namedBySidebar>
      <SettingsSection
        title={t('settings.providers.page.connect.title')}
        settingsItem="providers.connect"
        headerAction={(
          <Button variant="ghost" size="sm" disabled={auth.loading} onClick={() => void auth.refresh()}>
            {t('settings.capability.actions.refresh')}
          </Button>
        )}
        contentClassName="space-y-2.5"
      >
        {auth.loading && auth.providers.length === 0 ? (
          <p className="typography-meta text-muted-foreground">{t('settings.providers.page.state.loading')}</p>
        ) : auth.error ? (
          <p role="alert" className="typography-meta text-[var(--status-error)]">{auth.error}</p>
        ) : (
          <div className="space-y-2">
            {auth.providers.map((provider) => (
              <div key={provider.id} className="tr-tile rounded-lg px-3.5 py-3">
                <div className="flex flex-col gap-3 @xl:flex-row @xl:items-center @xl:justify-between">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="typography-ui-label font-medium text-foreground">{provider.name}</span>
                      {provider.configured ? (
                        <>
                          <SettingsCardPill tone="success">
                            {t('settings.providers.card.status.connected')}
                          </SettingsCardPill>
                          {authKindLabel(provider.authKind) ? (
                            <SettingsCardChip>{authKindLabel(provider.authKind)}</SettingsCardChip>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                    {provider.detail ? (
                      <p className="typography-meta text-muted-foreground">{provider.detail}</p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5 @xl:justify-end">
                    {provider.methods.includes('oauth') ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setSelected(provider.id);
                          void auth.start(provider.id, 'oauth');
                        }}
                      >
                        {t('settings.providers.page.actions.connect')}
                      </Button>
                    ) : null}
                    {provider.methods.includes('api_key') ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setSelected(provider.id);
                          void auth.start(provider.id, 'api_key');
                        }}
                      >
                        {t('settings.providers.page.auth.apiKeyLabel')}
                      </Button>
                    ) : null}
                    {provider.configured ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void auth.logout(provider.id)}
                      >
                        {t('settings.providers.page.actions.disconnect')}
                      </Button>
                    ) : null}
                  </div>
                </div>
                {selected === provider.id && auth.login ? (
                  <div className="mt-3 border-t border-edge-muted pt-3">
                    <ProviderLoginDialog
                      login={auth.login}
                      onReply={auth.reply}
                      onCancel={auth.cancel}
                      onDismiss={() => {
                        auth.dismiss();
                        setSelected(null);
                        void auth.refresh();
                      }}
                    />
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </SettingsSection>

      <SettingsSection
        title={t('settings.providers.page.custom.title')}
        info={t('settings.providers.page.custom.description')}
        settingsItem="providers.custom"
        contentClassName="space-y-4"
      >
        {endpoints.endpoints.length > 0 ? (
          <div className="space-y-2">
            {endpoints.endpoints.map((endpoint) => (
              <div
                key={endpoint.id}
                className="tr-tile flex flex-col gap-3 rounded-lg px-3.5 py-3 @xl:flex-row @xl:items-center @xl:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="typography-ui-label font-medium text-foreground">{endpoint.name}</span>
                    <SettingsCardChip>{protocolLabel(endpoint.api)}</SettingsCardChip>
                  </div>
                  <p dir="ltr" className="typography-meta break-all text-muted-foreground">{endpoint.baseUrl}</p>
                  {endpoint.models.length > 0 ? (
                    <p dir="ltr" className="typography-micro font-mono text-muted-foreground">
                      {endpoint.models
                        .map((model) => `${model.id}${model.input?.includes('image') ? ' (text+image)' : ''}`)
                        .join(', ')}
                    </p>
                  ) : null}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5 @xl:justify-end">
                  <Button size="sm" variant="ghost" onClick={() => startEditing(endpoint)}>
                    {t('settings.providers.page.actions.edit')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void endpoints.remove(endpoint.id)}>
                    {t('settings.providers.page.actions.disconnect')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : null}

        <div className="tr-tile space-y-4 rounded-lg p-4">
          <SettingsTwoColumn className="gap-4 @3xl:gap-6">
            <SettingsStackedField
              label={t('settings.providers.page.custom.field.name.label')}
              info={t('settings.providers.page.custom.field.name.info')}
              controlClassName="max-w-none"
            >
              <Input
                value={draft.name}
                placeholder={t('settings.providers.page.custom.field.name.placeholder')}
                aria-label={t('settings.providers.page.custom.field.name.label')}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            </SettingsStackedField>

            <SettingsStackedField
              label={t('settings.providers.page.custom.field.baseURL.label')}
              info={t('settings.providers.page.custom.field.baseURL.info')}
              controlClassName="max-w-none"
            >
              <Input
                dir="ltr"
                value={draft.baseUrl}
                placeholder={t('settings.providers.page.custom.field.baseURL.placeholder')}
                aria-label={t('settings.providers.page.custom.field.baseURL.label')}
                onChange={(event) => setDraft({ ...draft, baseUrl: event.target.value })}
              />
            </SettingsStackedField>

            <SettingsStackedField
              label={t('settings.providers.page.custom.field.protocol.label')}
              info={t('settings.providers.page.custom.field.protocol.info')}
            >
              <SettingsChipGroup<CustomEndpoint['api']>
                value={draft.api}
                aria-label={t('settings.providers.page.custom.field.protocol.label')}
                options={API_OPTIONS.map((option) => ({ value: option.value, label: t(option.labelKey) }))}
                onChange={(api) => setDraft({ ...draft, api })}
              />
            </SettingsStackedField>

            <SettingsStackedField
              label={t('settings.providers.page.custom.field.apiKey.label')}
              info={editing
                ? t('settings.providers.page.custom.field.apiKey.editInfo')
                : t('settings.providers.page.custom.field.apiKey.info')}
              controlClassName="max-w-none"
            >
              <Input
                type="password"
                value={draft.apiKey}
                placeholder={editing
                  ? t('settings.providers.page.custom.field.apiKey.editPlaceholder')
                  : t('settings.providers.page.custom.field.apiKey.placeholder')}
                aria-label={t('settings.providers.page.custom.field.apiKey.label')}
                onChange={(event) => setDraft({ ...draft, apiKey: event.target.value })}
              />
            </SettingsStackedField>
          </SettingsTwoColumn>

          <SettingsStackedField
            label={t('settings.providers.page.custom.models.title')}
            info={t('settings.providers.page.custom.discovery.info')}
            controlClassName="max-w-none"
          >
            <Textarea
              dir="ltr"
              rows={3}
              value={draft.models}
              placeholder="gpt-4o:image+text"
              aria-label={t('settings.providers.page.custom.models.title')}
              onChange={(event) => setDraft({ ...draft, models: event.target.value })}
              className="w-full font-mono typography-meta bg-transparent"
            />
          </SettingsStackedField>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              size="sm"
              disabled={saving || !draft.name.trim() || !draft.baseUrl.trim()}
              onClick={() => void saveEndpoint()}
            >
              {saving ? t('settings.providers.page.actions.saving') : t('settings.providers.page.custom.actions.save')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!draft.baseUrl.trim()}
              onClick={() => void endpoints.probeEndpoint({
                baseUrl: draft.baseUrl.trim(),
                api: draft.api,
                ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {}),
              })}
            >
              {t('settings.providers.page.custom.discovery.fetch')}
            </Button>
            {editing ? (
              <Button size="sm" variant="ghost" onClick={() => { setEditing(null); setDraft(emptyEndpoint); }}>
                {t('settings.providers.page.actions.cancel')}
              </Button>
            ) : null}
          </div>

          {endpoints.probe ? (
            <p className="typography-meta text-muted-foreground">
              {endpoints.probe.ok
                ? `${t('settings.providers.page.custom.discovery.review')}: ${endpoints.probe.models.join(', ')}`
                : endpoints.probe.error}
            </p>
          ) : null}
          {endpoints.error ? <p role="alert" className="typography-meta text-[var(--status-error)]">{endpoints.error}</p> : null}
        </div>
      </SettingsSection>

      <SettingsSection
        title={t('settings.providers.page.models.title')}
        settingsItem="providers.models"
        contentClassName="space-y-3"
      >
        {catalog.models.length > 0 ? (
          <SettingsCardSearch
            value={modelQuery}
            onChange={setModelQuery}
            placeholder={t('settings.providers.page.models.filterPlaceholder')}
            className="mb-0 max-w-[18rem]"
            compact
          />
        ) : null}

        {catalog.loading && catalog.models.length === 0 ? (
          <p className="typography-meta text-muted-foreground">{t('settings.providers.page.state.loading')}</p>
        ) : filteredModels.length === 0 && modelQuery.trim() ? (
          <p className="typography-meta text-muted-foreground">{t('settings.providers.page.models.noModelsMatchFilter')}</p>
        ) : (
          <div className="space-y-2">
            {filteredModels.map((model) => {
              const context = contextOf(model.provider, model.id);
              const fallbacks = fallbackOf(model.provider, model.id);
              return (
                <div
                  key={`${model.provider}/${model.id}`}
                  className="tr-tile flex flex-col gap-3 rounded-lg px-3.5 py-3 @2xl:flex-row @2xl:items-center @2xl:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="typography-ui-label font-medium text-foreground">{model.name}</span>
                      <SettingsCardChip>
                        {model.contextWindow} {t('settings.providers.page.models.tokenBadge.context')}
                      </SettingsCardChip>
                    </div>
                    <p dir="ltr" className="typography-micro truncate font-mono text-muted-foreground">
                      {model.provider}/{model.id}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-end gap-2">
                    <div className="space-y-1">
                      <span className="block typography-micro text-muted-foreground">
                        {t('settings.providers.models.contextOverride')}
                      </span>
                      <Input
                        inputSize="compact"
                        dir="ltr"
                        className="w-28 tabular-nums"
                        defaultValue={String(context?.override ?? '')}
                        placeholder={String(model.contextWindow)}
                        aria-label={`${model.name} ${t('settings.providers.models.contextOverride')}`}
                        onBlur={(event) => {
                          const value = Number.parseInt(event.target.value, 10);
                          void catalog.setContextWindow(model.provider, model.id, Number.isFinite(value) ? value : null);
                        }}
                      />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1 @2xl:flex-none">
                      <span className="block typography-micro text-muted-foreground">
                        {t('settings.providers.models.fallbacks')}
                      </span>
                      <Input
                        inputSize="compact"
                        dir="ltr"
                        className="w-full @2xl:w-52"
                        defaultValue={(fallbacks?.allowedFallbackModels ?? []).join(', ')}
                        placeholder="provider/model"
                        aria-label={`${model.name} ${t('settings.providers.models.fallbacks')}`}
                        onBlur={(event) => {
                          const values = event.target.value.split(',').map((entry) => entry.trim()).filter(Boolean);
                          void catalog.setFallback(model.provider, model.id, values.length > 0 ? values : null);
                        }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {catalog.error ? <p role="alert" className="typography-meta text-[var(--status-error)]">{catalog.error}</p> : null}
      </SettingsSection>

      <SettingsSection
        title={t('settings.providers.host.title')}
        description={hostDescription}
        contentClassName="space-y-5"
      >
        <SettingsFieldRow
          label={t('settings.providers.host.cacheWarming')}
          alignEnd={false}
        >
          <SettingsChipGroup
            value={host.cacheWarming?.mode ?? 'off'}
            options={cacheWarmingOptions}
            onChange={(mode) => void host.setCacheWarming(mode)}
            aria-label={t('settings.providers.host.cacheWarming')}
          />
        </SettingsFieldRow>

        <div className="space-y-2">
          <EnvironmentVariablesEditor
            names={host.status?.stored.varNames ?? []}
            disabled={host.loading}
            onSet={(name, value) => host.update({ set: [{ name, value }] })}
            onRemove={(name) => host.update({ unset: [name] })}
          />
        </div>

        {host.error ? <p role="alert" className="typography-meta text-[var(--status-error)]">{host.error}</p> : null}
        <PiHostSettingsFields />
      </SettingsSection>
    </SettingsPageLayout>
  );
};
