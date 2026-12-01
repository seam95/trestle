import React from 'react';
import type { McpScope, McpServerView, WireJson } from '@pialo/contracts';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { SettingsChipGroup, SettingsStackedField } from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import {
  configOf,
  draftFromConfig,
  isPlainHttpUrl,
  MCP_PRESETS,
  EMPTY_DRAFT,
  hasServerTransport,
  isValidMcpServerName,
  type ServerDraft,
} from './mcpServerDraft';

interface McpServerEditorDialogProps {
  open: boolean;
  mode: 'create' | 'edit';
  server?: McpServerView | null;
  rawConfig?: WireJson | null;
  loading?: boolean;
  loadError?: string | null;
  directory: string | null;
  onOpenChange: (open: boolean) => void;
  onSave: (input: {
    scope: McpScope;
    name: string;
    config: WireJson;
    expectedFingerprint?: string;
    mode: 'create' | 'update';
  }) => Promise<void>;
}

export const McpServerEditorDialog: React.FC<McpServerEditorDialogProps> = ({
  open,
  mode,
  server,
  rawConfig,
  loading = false,
  loadError = null,
  directory,
  onOpenChange,
  onSave,
}) => {
  const { t } = useI18n();
  const [draft, setDraft] = React.useState<ServerDraft>(() => {
    if (mode === 'edit' && server) {
      return rawConfig
        ? draftFromConfig(server.scope, server.name, rawConfig)
        : { ...EMPTY_DRAFT, scope: server.scope, name: server.name, transport: server.transport === 'http' ? 'http' : 'stdio' };
    }
    return { ...EMPTY_DRAFT, scope: directory ? 'project' : 'user' };
  });
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const name = draft.name.trim();
  const nameValid = isValidMcpServerName(name);
  const overrideOnly = mode === 'edit' && rawConfig != null && !hasServerTransport(rawConfig);
  const transportValid = overrideOnly || (draft.transport === 'http' ? draft.url.trim().length > 0 : draft.command.trim().length > 0);
  const canSave = !loading && !saving && nameValid && transportValid;

  const save = async (): Promise<void> => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    try {
      await onSave({
        scope: draft.scope,
        name,
        config: configOf(draft, mode === 'edit' && rawConfig ? rawConfig : undefined),
        expectedFingerprint: mode === 'edit' && server ? server.fingerprint : undefined,
        mode: mode === 'edit' ? 'update' : 'create',
      });
      onOpenChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{mode === 'edit' ? t('settings.mcp.workbench.editor.editTitle') : t('settings.mcp.workbench.editor.createTitle')}</DialogTitle>
          <DialogDescription>{t('settings.mcp.workbench.editor.description')}</DialogDescription>
        </DialogHeader>

        {loading ? (
          <p className="typography-meta text-muted-foreground">{t('settings.mcp.workbench.editor.loading')}</p>
        ) : loadError ? (
          <p className="typography-meta text-[var(--status-error)]">{loadError}</p>
        ) : (
          <div className="space-y-4">
            <SettingsStackedField
              label={t('settings.mcp.workbench.editor.scope')}
              description={!directory ? t('settings.mcp.workbench.editor.projectUnavailable') : undefined}
              descriptionPlacement="after"
            >
              {mode === 'edit' ? (
                <p className="typography-ui-label text-foreground">
                  {draft.scope === 'project' ? t('settings.capability.filter.project') : t('settings.capability.filter.user')}
                </p>
              ) : (
                <div id="mcp-scope">
                  <SettingsChipGroup
                    value={draft.scope}
                    options={[
                      { value: 'user', label: t('settings.capability.filter.user'), disabled: directory !== null },
                      { value: 'project', label: t('settings.capability.filter.project'), disabled: !directory },
                    ]}
                    onChange={(scope) => setDraft((current) => ({ ...current, scope }))}
                    aria-label={t('settings.mcp.workbench.editor.scope')}
                  />
                </div>
              )}
            </SettingsStackedField>

            <SettingsStackedField label={t('settings.mcp.workbench.editor.name')} controlClassName="max-w-none flex-col items-stretch">
              <Input
                id="mcp-name"
                value={draft.name}
                readOnly={mode === 'edit'}
                placeholder={t('settings.mcp.workbench.editor.namePlaceholder')}
                aria-label={t('settings.mcp.workbench.editor.name')}
                aria-invalid={draft.name.length > 0 && !nameValid}
                onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
              />
              {draft.name.length > 0 && !nameValid ? (
                <p className="typography-meta text-[var(--status-error)]">{t('settings.mcp.workbench.editor.nameInvalid')}</p>
              ) : null}
            </SettingsStackedField>

            <SettingsStackedField
              label={t('settings.mcp.workbench.editor.transport')}
              description={overrideOnly ? t('settings.mcp.workbench.editor.overrideOnly') : undefined}
              descriptionPlacement="after"
            >
              <div id="mcp-transport">
                <SettingsChipGroup
                  value={draft.transport}
                  options={[
                    { value: 'stdio', label: 'stdio', disabled: overrideOnly },
                    { value: 'http', label: 'HTTP', disabled: overrideOnly },
                  ]}
                  onChange={(transport) => setDraft((current) => ({ ...current, transport }))}
                  aria-label={t('settings.mcp.workbench.editor.transport')}
                />
              </div>
            </SettingsStackedField>

            {mode === 'create' ? (
              <div data-settings-item="mcp.presets" className="space-y-2">
                <p className="typography-meta text-muted-foreground">{t('settings.mcp.workbench.presetsHint')}</p>
                <div className="flex flex-wrap gap-1.5">
                  {MCP_PRESETS.map((preset) => (
                    <Button
                      key={preset.id}
                      size="sm"
                      variant="outline"
                      onClick={() => setDraft(draftFromConfig(draft.scope, preset.name, preset.config))}
                    >
                      {preset.name}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}

            {draft.transport === 'stdio' ? (
              <>
                <SettingsStackedField label={t('settings.mcp.workbench.editor.command')} controlClassName="max-w-none">
                  <Input id="mcp-command" aria-label={t('settings.mcp.workbench.editor.command')} value={draft.command} onChange={(event) => setDraft((current) => ({ ...current, command: event.target.value }))} />
                </SettingsStackedField>
                <SettingsStackedField label={t('settings.mcp.workbench.editor.arguments')} controlClassName="max-w-none">
                  <Input id="mcp-args" aria-label={t('settings.mcp.workbench.editor.arguments')} value={draft.args} onChange={(event) => setDraft((current) => ({ ...current, args: event.target.value }))} />
                </SettingsStackedField>
                <SettingsStackedField
                  label={t('settings.mcp.workbench.editor.environment')}
                  description={t('settings.mcp.workbench.editor.keyValueHint')}
                  controlClassName="max-w-none"
                >
                  <Textarea
                    id="mcp-env"
                    rows={3}
                    dir="ltr"
                    aria-label={t('settings.mcp.workbench.editor.environment')}
                    value={draft.env}
                    onChange={(event) => setDraft((current) => ({ ...current, env: event.target.value }))}
                    className="w-full font-mono typography-meta bg-transparent"
                  />
                </SettingsStackedField>
              </>
            ) : (
              <>
                <SettingsStackedField label={t('settings.mcp.workbench.editor.url')} controlClassName="max-w-none flex-col items-stretch">
                  <Input id="mcp-url" dir="ltr" aria-label={t('settings.mcp.workbench.editor.url')} value={draft.url} onChange={(event) => setDraft((current) => ({ ...current, url: event.target.value }))} />
                  {isPlainHttpUrl(draft.url) ? (
                    <p className="typography-meta text-[var(--status-warning)]">{t('settings.mcp.workbench.editor.plainHttp')}</p>
                  ) : null}
                </SettingsStackedField>
                <SettingsStackedField
                  label={t('settings.mcp.workbench.editor.headers')}
                  description={t('settings.mcp.workbench.editor.keyValueHint')}
                  controlClassName="max-w-none"
                >
                  <Textarea
                    id="mcp-headers"
                    rows={3}
                    dir="ltr"
                    aria-label={t('settings.mcp.workbench.editor.headers')}
                    value={draft.headers}
                    onChange={(event) => setDraft((current) => ({ ...current, headers: event.target.value }))}
                    className="w-full font-mono typography-meta bg-transparent"
                  />
                </SettingsStackedField>
              </>
            )}
            {error ? <p role="alert" className="typography-meta text-[var(--status-error)]">{error}</p> : null}
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('settings.mcp.workbench.editor.cancel')}</Button>
          <Button disabled={!canSave} onClick={() => void save()}>
            {saving ? t('settings.mcp.workbench.editor.saving') : t('settings.mcp.workbench.editor.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
