import React from 'react';

import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { SettingsFieldRow, SettingsSection } from '@/components/sections/shared/SettingsSection';
import { useProjectTrust } from '@/hooks/useProjectTrust';
import { useI18n } from '@/lib/i18n';

interface ProjectTrustTabProps {
  directory: string | null;
}

export const ProjectTrustTab: React.FC<ProjectTrustTabProps> = ({ directory }) => {
  const { t } = useI18n();
  const trust = useProjectTrust(directory);
  const summary = trust.summary;
  const pendingPiResources = summary?.pendingPiResources ?? [];
  const pendingAliasSkills = summary?.pendingAliasSkills ?? [];
  const acknowledgedSkills = summary?.acknowledgedSkills ?? [];
  const piTrusted = summary?.piResourceTrust === 'granted';

  if (!directory) {
    return (
      <SettingsSection title={t('settings.projects.trust.pi.title')}>
        <p className="typography-meta text-muted-foreground">{t('settings.capability.state.noProject')}</p>
      </SettingsSection>
    );
  }

  return (
    <>
      <SettingsSection
        title={t('settings.projects.trust.pi.title')}
        description={t('settings.projects.trust.pi.description')}
        settingsItem="projects.trust.pi-resources"
        headerAction={(
          <Button size="sm" variant="ghost" disabled={trust.loading || trust.busy} onClick={() => void trust.refresh()}>
            {t('settings.capability.actions.refresh')}
          </Button>
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <p className="typography-ui-label font-medium text-foreground">
              {piTrusted ? t('settings.projects.trust.pi.granted') : t('settings.projects.trust.pi.untrusted')}
            </p>
            {pendingPiResources.length > 0 ? (
              <p className="typography-meta text-[var(--status-warning)]">
                {t('settings.projects.trust.pi.pending', { resources: pendingPiResources.join(', ') })}
              </p>
            ) : null}
          </div>
          <Button
            size="sm"
            variant={piTrusted ? 'secondary' : 'default'}
            disabled={trust.loading || trust.busy}
            onClick={() => void trust.setPiResourceTrust(piTrusted ? 'untrusted' : 'granted')}
          >
            {piTrusted ? t('settings.projects.trust.pi.revoke') : t('settings.projects.trust.pi.grant')}
          </Button>
        </div>
        {trust.error ? <p role="alert" className="typography-meta text-[var(--status-error)]">{trust.error}</p> : null}
        {trust.loading && !summary ? <p className="typography-meta text-muted-foreground">{t('settings.capability.state.loading')}</p> : null}
      </SettingsSection>

      <SettingsSection
        title={t('settings.projects.trust.alias.title')}
        description={t('settings.projects.trust.alias.description')}
        settingsItem="projects.trust.alias-skills"
      >
        <SettingsFieldRow label={t('settings.projects.trust.alias.toggle')}>
          <Switch
            size="sm"
            checked={summary?.trusted ?? false}
            disabled={trust.loading || trust.busy}
            aria-label={t('settings.projects.trust.alias.toggle')}
            onCheckedChange={(checked: boolean) => void trust.setAliasSkillTrust(checked)}
          />
        </SettingsFieldRow>
        {pendingAliasSkills.length > 0 ? (
          <div className="space-y-2">
            <p className="typography-meta text-[var(--status-warning)]">
              {t('settings.projects.trust.alias.pending', { skills: pendingAliasSkills.join(', ') })}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {pendingAliasSkills.map((name) => (
                <Button
                  key={name}
                  size="xs"
                  variant="secondary"
                  disabled={trust.busy}
                  onClick={() => void trust.acknowledgeSkills([name])}
                >
                  {name}
                </Button>
              ))}
              <Button
                size="xs"
                variant="ghost"
                disabled={trust.busy}
                onClick={() => void trust.acknowledgeSkills(pendingAliasSkills)}
              >
                {t('settings.projects.trust.alias.acknowledgeAll')}
              </Button>
            </div>
          </div>
        ) : null}
        <div className="space-y-1">
          <p className="typography-ui-label font-medium text-foreground">{t('settings.projects.trust.alias.acknowledged')}</p>
          <p className="typography-meta text-muted-foreground">
            {acknowledgedSkills.length > 0
              ? acknowledgedSkills.join(', ')
              : t('settings.projects.trust.alias.none')}
          </p>
        </div>
      </SettingsSection>
    </>
  );
};
