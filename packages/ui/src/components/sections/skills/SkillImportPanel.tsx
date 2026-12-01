import React from 'react';
import type {
  SkillImportRunResult,
  SkillScanResult,
} from '@pialo/contracts';
import { skillImportSlug } from '@pialo/contracts';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SettingsBadge, SettingsChipGroup } from '@/components/sections/shared/SettingsSection';
import { piClient } from '@/lib/pi/client';
import { useI18n } from '@/lib/i18n';

interface SkillImportPanelProps {
  directory: string | null;
  onImported: () => void;
}

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

export const SkillImportPanel: React.FC<SkillImportPanelProps> = ({ directory, onImported }) => {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const [scan, setScan] = React.useState<SkillScanResult | null>(null);
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(new Set());
  const [scope, setScope] = React.useState<'user' | 'project'>(directory ? 'project' : 'user');
  const [scanning, setScanning] = React.useState(false);
  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<SkillImportRunResult | null>(null);
  const duplicateNames = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const candidate of scan?.candidates ?? []) {
      const slug = skillImportSlug(candidate.name);
      counts.set(slug, (counts.get(slug) ?? 0) + 1);
    }
    return new Set([...counts].filter(([, count]) => count > 1).map(([slug]) => slug));
  }, [scan]);

  const scanNow = async (): Promise<void> => {
    setScanning(true);
    setError(null);
    setResult(null);
    try {
      const next = await piClient.scanSkills(directory);
      setScan(next);
      setSelected(new Set());
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setScanning(false);
    }
  };

  const toggle = (id: string): void => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const run = async (): Promise<void> => {
    if (!scan || selected.size === 0) return;
    setRunning(true);
    setError(null);
    try {
      const outcome = await piClient.runSkillImport({
        scanId: scan.scanId,
        candidateIds: [...selected],
        scope,
        directory: directory ?? undefined,
      });
      setResult(outcome);
      setScan(null);
      onImported();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setRunning(false);
    }
  };

  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        data-settings-item="skills.import"
        onClick={() => {
          setOpen(true);
          void scanNow();
        }}
      >
        {t('settings.skills.import.action')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t('settings.skills.import.title')}</DialogTitle>
            <DialogDescription>{t('settings.skills.import.description')}</DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] space-y-4 overflow-y-auto pe-1">
            {scanning ? <p className="typography-meta text-muted-foreground">{t('settings.capability.state.loading')}</p> : null}
            {error ? <p role="alert" className="typography-meta text-[var(--status-error)]">{error}</p> : null}
            {result ? (
              <div className="space-y-3">
                {result.imported.length > 0 ? (
                  <div>
                    <p className="typography-ui-label font-medium text-[var(--status-success)]">{t('settings.skills.import.imported')}</p>
                    <ul className="mt-1 space-y-1">
                      {result.imported.map((entry) => (
                        <li key={entry.id} className="typography-meta text-muted-foreground">{entry.name}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {result.skipped.length > 0 ? (
                  <div>
                    <p className="typography-ui-label font-medium">{t('settings.skills.import.skipped')}</p>
                    <ul className="mt-1 space-y-1">
                      {result.skipped.map((entry) => (
                        <li key={entry.id} className="typography-meta text-muted-foreground">{entry.name}: {entry.reason}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {result.failed.length > 0 ? (
                  <div>
                    <p className="typography-ui-label font-medium text-[var(--status-error)]">{t('settings.skills.import.failed')}</p>
                    <ul className="mt-1 space-y-1">
                      {result.failed.map((entry) => (
                        <li key={entry.id} className="typography-meta text-muted-foreground">{entry.name}: {entry.reason}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            ) : null}
            {scan ? (
              <>
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="typography-meta text-muted-foreground">{t('settings.skills.import.scope')}</span>
                  <SettingsChipGroup
                    value={scope}
                    options={[
                      { value: 'user', label: t('settings.skills.import.user'), disabled: directory !== null },
                      { value: 'project', label: t('settings.skills.import.project'), disabled: directory === null },
                    ]}
                    onChange={setScope}
                    aria-label={t('settings.skills.import.scope')}
                  />
                  {directory === null ? (
                    <span className="typography-micro text-muted-foreground">{t('settings.skills.import.noProject')}</span>
                  ) : null}
                </div>
                {scan.candidates.length === 0 ? (
                  <p className="typography-meta text-muted-foreground">{t('settings.skills.import.empty')}</p>
                ) : null}
                {scan.candidates.length > 0 ? (
                  <label className="flex items-center gap-2 typography-meta">
                    <input
                      type="checkbox"
                      aria-label={t('settings.skills.import.selectAll')}
                      checked={selected.size === scan.candidates.length}
                      onChange={() => setSelected(
                        selected.size === scan.candidates.length
                          ? new Set()
                          : new Set(scan.candidates.map((candidate) => candidate.id)),
                      )}
                    />
                    {t('settings.skills.import.selectAll')}
                  </label>
                ) : null}
                {scan.sources.map((source) => {
                  const candidates = scan.candidates.filter((candidate) => candidate.tool === source.tool);
                  if (candidates.length === 0 && !source.error) return null;
                  return (
                    <div key={source.tool} className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="typography-ui-label font-medium">{source.label}</span>
                        <span dir="ltr" className="typography-micro font-mono text-muted-foreground">{source.path}</span>
                        <span className="typography-micro tabular-nums text-muted-foreground">{source.count}</span>
                      </div>
                      {source.error ? (
                        <p className="typography-meta text-[var(--status-warning)]">{source.error}</p>
                      ) : null}
                      {candidates.map((candidate) => (
                        <label key={candidate.id} className="tr-tile flex items-start gap-2.5 rounded-lg px-3 py-2">
                          <input
                            type="checkbox"
                            aria-label={candidate.name}
                            className="mt-1"
                            checked={selected.has(candidate.id)}
                            onChange={() => toggle(candidate.id)}
                          />
                          <span className="min-w-0 space-y-0.5">
                            <span className="flex flex-wrap items-center gap-2 typography-ui-label font-medium text-foreground">
                              {candidate.name}
                              {duplicateNames.has(skillImportSlug(candidate.name)) ? (
                                <SettingsBadge>{t('settings.skills.import.duplicateName')}</SettingsBadge>
                              ) : null}
                            </span>
                            <span className="block typography-meta text-muted-foreground">{candidate.description}</span>
                            <span dir="ltr" className="block typography-micro break-all font-mono text-muted-foreground">{candidate.path}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                  );
                })}
              </>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>{t('settings.skills.import.close')}</Button>
            <Button variant="ghost" disabled={scanning || running} onClick={() => void scanNow()}>
              {t('settings.skills.import.rescan')}
            </Button>
            <Button disabled={!scan || selected.size === 0 || running} onClick={() => void run()}>
              {running ? t('settings.skills.import.running') : t('settings.skills.import.run')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
