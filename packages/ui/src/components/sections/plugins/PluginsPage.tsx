import React from 'react';
import type { PackagesCatalogResult, WirePackageEntry } from '@pialo/contracts';
import { SUBAGENTS_PLUGIN_ID, SUBSESSIONS_PLUGIN_ID, TOOL_SEARCH_PLUGIN_ID } from '@pialo/contracts';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  CapabilityEmptyState,
  CapabilityToolbar,
  ProjectTrustNotice,
  type CapabilityFilterOption,
} from '@/components/sections/shared/CapabilityWorkbench';
import { openProjectTrustSettings } from '@/components/sections/shared/capabilityTrustNavigation';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SettingsChipGroup, SettingsSection, SettingsStackedField } from '@/components/sections/shared/SettingsSection';
import { usePluginsSettings } from '@/hooks/usePluginsSettings';
import { useSettingsDirectory } from '@/hooks/useSettingsDirectory';
import { useI18n } from '@/lib/i18n';
import { BuiltinPluginsSection } from './BuiltinPluginsSection';
import { InstalledPluginsSection } from './InstalledPluginsSection';
import { BUILTIN_PLUGINS, matchingBuiltinPlugins } from './builtinPlugins';
import { groupInstalledPlugins, installedPluginsMatch, type InstalledItem, type InstalledScope } from './installedPlugins';

type ScopeFilter = 'all' | 'builtin' | 'user' | 'project';

export const PluginsPage: React.FC = () => {
  const { t } = useI18n();
  const directory = useSettingsDirectory();
  const controller = usePluginsSettings(directory);
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const [scopeFilter, setScopeFilter] = React.useState<ScopeFilter>('all');
  const [search, setSearch] = React.useState('');
  const [installOpen, setInstallOpen] = React.useState(false);
  const [installScope, setInstallScope] = React.useState<'user' | 'project'>(directory ? 'project' : 'user');
  const [installSource, setInstallSource] = React.useState('');
  const [installing, setInstalling] = React.useState(false);
  const [installError, setInstallError] = React.useState<string | null>(null);

  const catalog: PackagesCatalogResult | null = controller.catalog;
  const packages = catalog?.packages ?? [];
  const extensions = catalog?.extensions ?? [];
  const failures = catalog?.installFailures ?? [];
  const extensionErrors = extensions.filter((extension) => Boolean(extension.error));
  const attention = failures.length > 0 || extensionErrors.length > 0;
  const installed = groupInstalledPlugins(packages, extensions);
  const installedCounts = {
    user: installed.filter((item) => item.scope === 'user').length,
    project: installed.filter((item) => item.scope === 'project').length,
  };
  const counts = {
    all: BUILTIN_PLUGINS.length + installedCounts.user + installedCounts.project,
    builtin: BUILTIN_PLUGINS.length,
    user: installedCounts.user,
    project: installedCounts.project,
  };
  const filterOptions: CapabilityFilterOption<ScopeFilter>[] = [
    { value: 'all', label: t('settings.capability.filter.all'), count: counts.all },
    { value: 'builtin', label: t('settings.capability.filter.builtin'), count: counts.builtin },
    { value: 'user', label: t('settings.capability.filter.user'), count: counts.user },
    { value: 'project', label: t('settings.capability.filter.project'), count: counts.project },
  ];
  const query = search.trim();
  const builtinMatches = matchingBuiltinPlugins(query, t).length > 0;
  const installedMatches = installed.filter((item) => installedPluginsMatch(query, item));
  const scopedInstalled = installedMatches.filter((item) => scopeFilter === 'all' || item.scope === scopeFilter);
  const showBuiltin = (scopeFilter === 'all' || scopeFilter === 'builtin') && builtinMatches;
  const showInstalled = scopeFilter !== 'builtin' && (query === '' || installedMatches.length > 0);
  const searchMiss = !showBuiltin && !showInstalled;
  const busy = controller.busyKey !== null;
  const showTrustNotice = directory !== null
    && controller.trust !== null
    && controller.trust.piResourceTrust !== 'granted';
  const catalogDriven = {
    subagents: extensions.find((entry) => entry.id === SUBAGENTS_PLUGIN_ID) ?? null,
    subsessions: extensions.find((entry) => entry.id === SUBSESSIONS_PLUGIN_ID) ?? null,
    toolSearch: extensions.find((entry) => entry.id === TOOL_SEARCH_PLUGIN_ID) ?? null,
  };

  const openInstall = () => {
    setInstallScope(directory ? 'project' : 'user');
    setInstallSource('');
    setInstallError(null);
    setInstallOpen(true);
  };

  const install = async (): Promise<void> => {
    const source = installSource.trim();
    if (!source || installing) return;
    setInstalling(true);
    setInstallError(null);
    const failure = await controller.install(installScope, source);
    setInstalling(false);
    if (failure === null) setInstallOpen(false);
    else setInstallError(failure || t('settings.plugins.workbench.installFailed', { source }));
  };

  const remove = async (entry: WirePackageEntry): Promise<void> => {
    const confirmed = await confirm({
      title: t('settings.plugins.workbench.removeTitle', { source: entry.source }),
      message: t('settings.plugins.workbench.removeMessage'),
      action: t('settings.plugins.workbench.remove'),
      destructive: true,
    });
    if (!confirmed) return;
    await controller.remove(entry.scope, entry.source);
  };

  const installedEmptyState = (): React.ReactNode => {
    if (query !== '' && scopeFilter !== 'builtin') {
      return <CapabilityEmptyState icon="plug-2" title={t('settings.plugins.workbench.noMatches', { query })} />;
    }
    if (installed.length === 0) {
      return <CapabilityEmptyState icon="plug-2" title={t('settings.plugins.workbench.emptyInstalled')} />;
    }
    if (scopeFilter === 'user') {
      return <CapabilityEmptyState icon="plug-2" title={t('settings.plugins.workbench.emptyScopeUser')} />;
    }
    if (scopeFilter === 'project') {
      return <CapabilityEmptyState icon="plug-2" title={t('settings.plugins.workbench.emptyScopeProject')} />;
    }
    return null;
  };

  const renderInstalled = (items: InstalledItem[]) => (
    <InstalledPluginsSection
      items={items}
      emptyState={installedEmptyState()}
      busy={busy}
      onSetPackageEnabled={async (source, enabled) => { await controller.setPackageEnabled(source, enabled); }}
      onUpdate={async (scope, source) => { await controller.update(scope, source); }}
      onRemove={remove}
      onSetResourceEnabled={async (id, enabled, scope: InstalledScope) => { await controller.setResourceEnabled(id, enabled, scope); }}
    />
  );

  return (
    <SettingsPageLayout title={t('settings.page.plugins.title')} namedBySidebar showSaveStatus>
      <CapabilityToolbar
        filterValue={scopeFilter}
        filterOptions={filterOptions}
        onFilterChange={setScopeFilter}
        filterAriaLabel={t('settings.capability.filterAria')}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder={t('settings.plugins.workbench.searchPlaceholder')}
        searchAriaLabel={t('settings.plugins.workbench.searchPlaceholder')}
        showProjectSelector={false}
        actions={(
          <>
            <Button size="sm" variant="ghost" disabled={controller.loading} onClick={() => void controller.refresh()}>
              {t('settings.capability.actions.refresh')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              data-settings-item="plugins.updates"
              disabled={controller.checkingUpdates}
              onClick={() => void controller.checkUpdates()}
            >
              {controller.checkingUpdates
                ? t('settings.plugins.workbench.updates.checking')
                : t('settings.plugins.workbench.updates.check')}
            </Button>
            <Button size="sm" data-settings-item="plugins.install" onClick={openInstall}>
              {t('settings.plugins.workbench.install')}
            </Button>
          </>
        )}
      />

      {showTrustNotice && directory ? (
        <div className="mb-5">
          <ProjectTrustNotice
            directory={directory}
            title={t('settings.plugins.workbench.trust.title')}
            description={t('settings.plugins.workbench.trust.description')}
            actionLabel={t('settings.capability.trust.action')}
            onManageTrust={() => openProjectTrustSettings(directory)}
          />
        </div>
      ) : null}

      {controller.error ? (
        <p role="alert" className="mb-5 typography-meta text-[var(--status-error)]">{controller.error}</p>
      ) : null}

      {controller.updates ? (
        <SettingsSection title={t('settings.plugins.workbench.updates.title')}>
          {controller.updates.offline ? (
            <p className="typography-meta text-muted-foreground">{t('settings.plugins.workbench.updates.offline')}</p>
          ) : controller.updates.error ? (
            <p className="typography-meta text-[var(--status-error)]">
              {t('settings.plugins.workbench.updates.failed', { error: controller.updates.error })}
            </p>
          ) : controller.updates.updates.length === 0 ? (
            <p className="typography-meta text-muted-foreground">{t('settings.plugins.workbench.updates.empty')}</p>
          ) : (
            <div className="space-y-2">
              {controller.updates.updates.map((update) => (
                <div
                  key={`${update.scope}:${update.source}`}
                  className="tr-tile flex flex-wrap items-center justify-between gap-2 rounded-lg px-3.5 py-3"
                >
                  <span dir="ltr" className="typography-code break-all text-foreground">{update.displayName}</span>
                  <Button size="sm" variant="outline" onClick={() => void controller.update(update.scope, update.source)}>
                    {t('settings.plugins.workbench.updates.update')}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </SettingsSection>
      ) : null}

      {attention ? (
        <SettingsSection title={t('settings.plugins.workbench.attention')}>
          <div className="space-y-2">
            {failures.map((failure) => (
              <div key={`${failure.scope}:${failure.source}`} className="rounded-lg bg-[var(--status-warning)]/10 px-3.5 py-3">
                <p className="typography-ui-label font-medium text-foreground">
                  {t('settings.plugins.workbench.installFailed', { source: failure.source })}
                </p>
                <p className="typography-meta break-all text-muted-foreground">{failure.message}</p>
              </div>
            ))}
            {extensionErrors.map((extension) => (
              <div key={extension.path} className="rounded-lg bg-[var(--status-error)]/10 px-3.5 py-3">
                <p className="typography-ui-label font-medium text-foreground">
                  {t('settings.plugins.workbench.extensionFailed')}
                </p>
                <p dir="ltr" className="typography-meta break-all text-muted-foreground">{extension.path}</p>
                <p className="typography-meta text-[var(--status-error)]">{extension.error}</p>
              </div>
            ))}
          </div>
        </SettingsSection>
      ) : null}

      {searchMiss ? (
        <SettingsSection title={t('settings.plugins.workbench.group.installed')} settingsItem="plugins.packages">
          <CapabilityEmptyState icon="plug-2" title={t('settings.plugins.workbench.noMatches', { query })} />
        </SettingsSection>
      ) : (
        <>
          {showBuiltin ? (
            <BuiltinPluginsSection
              query={query}
              catalogDriven={catalogDriven}
              busyKey={controller.busyKey}
              onSetResourceEnabled={async (id, enabled, scope) => { await controller.setResourceEnabled(id, enabled, scope); }}
            />
          ) : null}
          {showInstalled ? renderInstalled(scopedInstalled) : null}
        </>
      )}

      <Dialog open={installOpen} onOpenChange={setInstallOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('settings.plugins.workbench.installTitle')}</DialogTitle>
            <DialogDescription>{t('settings.plugins.workbench.installDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <SettingsStackedField
              label={t('settings.plugins.workbench.scope')}
              description={!directory ? t('settings.plugins.workbench.projectUnavailable') : undefined}
              descriptionPlacement="after"
            >
              <div id="plugins-scope">
                <SettingsChipGroup
                  value={installScope}
                  options={[
                    { value: 'user', label: t('settings.capability.filter.user') },
                    { value: 'project', label: t('settings.capability.filter.project'), disabled: !directory },
                  ]}
                  onChange={setInstallScope}
                  aria-label={t('settings.plugins.workbench.scope')}
                />
              </div>
            </SettingsStackedField>
            <SettingsStackedField label={t('settings.plugins.workbench.source')} controlClassName="max-w-none">
              <Input
                id="plugins-source"
                dir="ltr"
                value={installSource}
                placeholder={t('settings.plugins.workbench.sourcePlaceholder')}
                aria-label={t('settings.plugins.workbench.source')}
                onChange={(event) => setInstallSource(event.target.value)}
              />
            </SettingsStackedField>
            {installError ? <p role="alert" className="typography-meta text-[var(--status-error)]">{installError}</p> : null}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setInstallOpen(false)}>{t('settings.common.actions.cancel')}</Button>
            <Button disabled={installing || busy || !installSource.trim()} onClick={() => void install()}>
              {installing ? t('settings.common.actions.saving') : t('settings.plugins.workbench.installAction')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {confirmDialog}
    </SettingsPageLayout>
  );
};
