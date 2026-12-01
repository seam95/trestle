import React from 'react'

import { Button } from '@/components/ui/button'
import { Icon } from '@/components/icon/Icon'
import { openProjectTrustSettings } from '@/components/sections/shared/capabilityTrustNavigation'
import { useProjectTrust } from '@/hooks/useProjectTrust'
import { useI18n } from '@/lib/i18n'

interface ProjectTrustBannerProps {
  directory: string | null
}

export const ProjectTrustBanner: React.FC<ProjectTrustBannerProps> = ({ directory }) => {
  const { t } = useI18n()
  const trust = useProjectTrust(directory)
  const summary = trust.summary
  const pendingPi = summary?.pendingPiResources ?? []
  const pendingAlias = summary?.pendingAliasSkills ?? []
  const pending = pendingPi.length + pendingAlias.length
  if (!directory || !summary || pending === 0 || summary.deferred) return null

  const details = [
    pendingPi.length > 0 ? t('settings.projects.trust.banner.pi', { resources: pendingPi.join(', ') }) : null,
    pendingAlias.length > 0 ? t('settings.projects.trust.banner.alias', { skills: pendingAlias.join(', ') }) : null,
  ].filter((entry): entry is string => entry !== null).join(' · ')

  const trustAliasSkills = async (): Promise<void> => {
    await trust.setAliasSkillTrust(true)
    if (pendingAlias.length > 0) await trust.acknowledgeSkills(pendingAlias)
  }

  return (
    <div className="mx-3 mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-[var(--status-warning-background)] px-3 py-2 text-[var(--status-warning-text)]">
      <Icon name="shield" className="size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="typography-ui-label font-medium">{t('settings.projects.trust.banner.title')}</p>
        <p className="typography-meta">{details}</p>
        {trust.error ? <p className="typography-meta text-[var(--status-error)]">{trust.error}</p> : null}
      </div>
      {pendingPi.length > 0 ? (
        <Button
          size="sm"
          disabled={trust.busy}
          onClick={() => void trust.setPiResourceTrust('granted')}
        >
          {t('settings.projects.trust.pi.grant')}
        </Button>
      ) : null}
      {pendingAlias.length > 0 ? (
        <Button
          size="sm"
          variant="secondary"
          disabled={trust.busy}
          onClick={() => void trustAliasSkills()}
        >
          {t('settings.projects.trust.alias.toggle')}
        </Button>
      ) : null}
      <Button
        size="sm"
        variant="secondary"
        disabled={trust.busy}
        onClick={() => openProjectTrustSettings(directory)}
      >
        {t('settings.projects.trust.banner.manage')}
      </Button>
      <Button size="sm" variant="ghost" disabled={trust.busy} onClick={() => void trust.deferReview()}>
        {t('settings.projects.trust.banner.later')}
      </Button>
    </div>
  )
}
