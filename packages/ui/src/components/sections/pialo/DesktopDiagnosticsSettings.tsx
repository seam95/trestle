import * as React from 'react';

import { Button } from '@/components/ui/button';
import { BusyDots } from '@/components/ui/busy-dots';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  SETTINGS_OPTION_STACK_CLASS,
  SettingsCheckboxRow,
  SettingsSection,
} from '@/components/sections/shared/SettingsSection';
import {
  createRendererHeapSnapshot,
  openRendererDiagnosticsFolder,
  setRendererDiagnosticsSettings,
  type RendererDiagnosticsCaptureResult,
} from '@/lib/desktopRendererDiagnostics';
import { useRendererDiagnosticsSettings } from '@/hooks/useRendererDiagnosticsSettings';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { reportSettingsSaveState } from '@/lib/persistence';
import { captureRuntimeInstance, getRuntimeEndpointGeneration } from '@/lib/runtime-switch';

type SavingSlot = 'watchdog' | 'auto' | null;
type CaptureState = 'running' | RendererDiagnosticsCaptureResult | null;

const captureMessageKey = (result: RendererDiagnosticsCaptureResult): I18nKey => {
  if (result.status === 'denied' && result.reason === 'remote-exposed-process') {
    return 'settings.pialo.rendererDiagnostics.capture.remoteProcess';
  }
  switch (result.status) {
    case 'completed':
      return 'settings.pialo.rendererDiagnostics.capture.completed';
    case 'cancelled':
      return 'settings.pialo.rendererDiagnostics.capture.cancelled';
    case 'busy':
      return 'settings.pialo.rendererDiagnostics.capture.busy';
    case 'timeout':
      return 'settings.pialo.rendererDiagnostics.capture.timeout';
    case 'too-large':
      return 'settings.pialo.rendererDiagnostics.capture.tooLarge';
    case 'queue-overflow':
      return 'settings.pialo.rendererDiagnostics.capture.queueOverflow';
    case 'quota':
    case 'disk':
      return 'settings.pialo.rendererDiagnostics.capture.quota';
    case 'debugger-busy':
      return 'settings.pialo.rendererDiagnostics.capture.debuggerBusy';
    case 'denied':
    case 'disabled':
    case 'unavailable':
      return 'settings.pialo.rendererDiagnostics.capture.denied';
    default:
      return 'settings.pialo.rendererDiagnostics.capture.failed';
  }
};

export const DesktopDiagnosticsSettings: React.FC = () => {
  const { t } = useI18n();
  const { confirm, dialog } = useConfirmDialog();
  const { available, settings, error, setSettings, setError } = useRendererDiagnosticsSettings();
  const [saving, setSaving] = React.useState<SavingSlot>(null);
  const [captureState, setCaptureState] = React.useState<{ value: CaptureState; generation: number }>({
    value: null,
    generation: getRuntimeEndpointGeneration(),
  });
  const capture = captureState.generation === getRuntimeEndpointGeneration() ? captureState.value : null;
  const [opening, setOpening] = React.useState(false);

  if (!available) return null;

  const persist = async (
    patch: { enabled: boolean } | { autoHeapSnapshots: boolean },
    slot: Exclude<SavingSlot, null>,
  ): Promise<boolean> => {
    const stillCurrent = captureRuntimeInstance();
    setSaving(slot);
    setError(null);
    reportSettingsSaveState('saving');
    const result = await setRendererDiagnosticsSettings(patch);
    if (!stillCurrent()) {
      setSaving(null);
      reportSettingsSaveState('saved');
      return false;
    }
    setSaving(null);
    if (!result.ok) {
      reportSettingsSaveState('error');
      setError(t('settings.pialo.rendererDiagnostics.error.saveFailed'));
      if (result.settings) setSettings(result.settings);
      return false;
    }
    reportSettingsSaveState('saved');
    setSettings(result.settings);
    return true;
  };

  const toggleWatchdog = async (next: boolean): Promise<void> => {
    await persist({ enabled: next }, 'watchdog');
  };

  const toggleAutomaticSnapshots = async (next: boolean): Promise<void> => {
    if (next) {
      const confirmed = await confirm({
        title: t('settings.pialo.rendererDiagnostics.confirm.autoTitle'),
        message: t('settings.pialo.rendererDiagnostics.confirm.autoMessage'),
        action: t('settings.pialo.rendererDiagnostics.confirm.autoAction'),
      });
      if (!confirmed) return;
    }
    await persist({ autoHeapSnapshots: next }, 'auto');
  };

  const createSnapshot = async (): Promise<void> => {
    const confirmed = await confirm({
      title: t('settings.pialo.rendererDiagnostics.confirm.manualTitle'),
      message: t('settings.pialo.rendererDiagnostics.confirm.manualMessage'),
      action: t('settings.pialo.rendererDiagnostics.confirm.manualAction'),
    });
    if (!confirmed) return;
    const stillCurrent = captureRuntimeInstance();
    const generation = getRuntimeEndpointGeneration();
    setCaptureState({ value: 'running', generation });
    setError(null);
    const result = await createRendererHeapSnapshot();
    if (!stillCurrent()) return;
    setCaptureState({ value: result, generation });
  };

  const openFolder = async (): Promise<void> => {
    const stillCurrent = captureRuntimeInstance();
    setOpening(true);
    setError(null);
    const opened = await openRendererDiagnosticsFolder();
    if (!stillCurrent()) {
      setOpening(false);
      return;
    }
    setOpening(false);
    if (!opened) setError(t('settings.pialo.rendererDiagnostics.error.openFailed'));
  };

  const busy = saving !== null || capture === 'running' || opening || settings === null;
  const captureResult = capture !== null && capture !== 'running' ? capture : null;
  const captureMessage = capture === 'running'
    ? t('settings.pialo.rendererDiagnostics.capture.inProgress')
    : captureResult
      ? t(captureMessageKey(captureResult))
      : '';
  const captureFailed = captureResult !== null && captureResult.status !== 'completed';

  return (
    <SettingsSection
      title={t('settings.pialo.rendererDiagnostics.section.title')}
      description={t('settings.pialo.rendererDiagnostics.section.description')}
    >
      <div className={SETTINGS_OPTION_STACK_CLASS}>
        <SettingsCheckboxRow
          checked={settings?.enabled === true}
          onChange={(next) => { void toggleWatchdog(next); }}
          disabled={busy}
          label={t('settings.pialo.rendererDiagnostics.field.watchdog')}
          ariaLabel={t('settings.pialo.rendererDiagnostics.field.watchdogAria')}
          info={t('settings.pialo.rendererDiagnostics.field.watchdogInfo')}
          settingsItem="general.desktop-renderer-watchdog"
        />
        <SettingsCheckboxRow
          checked={settings?.autoHeapSnapshots === true}
          onChange={(next) => { void toggleAutomaticSnapshots(next); }}
          disabled={busy || settings?.enabled !== true}
          label={t('settings.pialo.rendererDiagnostics.field.autoHeapSnapshots')}
          ariaLabel={t('settings.pialo.rendererDiagnostics.field.autoHeapSnapshotsAria')}
          info={t('settings.pialo.rendererDiagnostics.field.autoHeapSnapshotsInfo')}
          description={settings?.enabled === true
            ? undefined
            : t('settings.pialo.rendererDiagnostics.field.autoHeapSnapshotsNeedsWatchdog')}
          settingsItem="general.desktop-auto-heap-snapshots"
        />
      </div>

      <div className="space-y-2" data-settings-item="general.desktop-create-heap-snapshot">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="xs" variant="outline" disabled={busy} onClick={() => { void createSnapshot(); }}>
            {t('settings.pialo.rendererDiagnostics.actions.createHeapSnapshot')}
          </Button>
          <Button size="xs" variant="ghost" disabled={opening} onClick={() => { void openFolder(); }}>
            {t('settings.pialo.rendererDiagnostics.actions.openFolder')}
          </Button>
        </div>
        <p
          role="status"
          aria-live="polite"
          className={`min-h-4 typography-micro ${captureFailed ? 'text-[var(--status-error)]' : 'text-muted-foreground'}`}
        >
          {captureMessage}
          {capture === 'running' ? <BusyDots /> : null}
        </p>
        {error ? <p className="typography-micro text-[var(--status-error)]">{error}</p> : null}
      </div>
      {dialog}
    </SettingsSection>
  );
};
