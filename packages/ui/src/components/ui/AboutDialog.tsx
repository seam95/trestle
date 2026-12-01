import React from 'react';
import {
  Dialog,
  DialogContent,
} from '@/components/ui/dialog';
import { AboutLogo } from '@/components/ui/AboutLogo';
import { debugUtils } from '@/lib/debug';
import { buildDiagnosticLog } from '@/lib/diagnostics/export';
import { cn } from '@/lib/utils';
import { toast } from '@/components/ui';
import { Spinner } from '@/components/ui/spinner';
import { useI18n } from '@/lib/i18n';
import { getDesktopAppVersion } from '@/lib/desktopNative';
import { runtimeFetch } from '@/lib/runtime-fetch';

const VERSION_SLOT = '\u0000';

interface AboutDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const AboutDialog: React.FC<AboutDialogProps> = ({
  open,
  onOpenChange,
}) => {
  const { t } = useI18n();
  const [version, setVersion] = React.useState<string | null | undefined>(undefined);
  const [isCopyingDiagnostics, setIsCopyingDiagnostics] = React.useState(false);
  const [copiedDiagnostics, setCopiedDiagnostics] = React.useState(false);
  const [diagnosticsReport, setDiagnosticsReport] = React.useState<string | null>(null);
  const [isPreparingDiagnostics, setIsPreparingDiagnostics] = React.useState(false);

  const handleCopyDiagnostics = React.useCallback(async () => {
    if (isCopyingDiagnostics) return;
    setIsCopyingDiagnostics(true);
    setCopiedDiagnostics(false);
    try {
      if (!diagnosticsReport) {
        toast.error(t('aboutDialog.toast.copyFailed'), {
          description: t('aboutDialog.toast.diagnosticsNotReady'),
        });
        return;
      }

      const result = await debugUtils.copyTextToClipboard(diagnosticsReport);
      if (result.ok) {
        setCopiedDiagnostics(true);
        toast.success(t('aboutDialog.toast.diagnosticsCopied'));
      } else {
        toast.error(t('aboutDialog.toast.copyFailed'), {
          description: result.error,
        });
      }
    } catch (error) {
      toast.error(t('aboutDialog.toast.copyFailed'));
      console.error('Failed to copy diagnostics:', error);
    } finally {
      setIsCopyingDiagnostics(false);
    }
  }, [diagnosticsReport, isCopyingDiagnostics, t]);

  React.useEffect(() => {
    if (!open) return;

    let cancelled = false;
    const fetchVersion = async () => {
      try {
        const response = await runtimeFetch('/api/version');
        if (response.ok) {
          const data = await response.json();
          if (typeof data.pialoVersion === 'string' && data.pialoVersion.trim()) {
            if (!cancelled) setVersion(data.pialoVersion);
            return;
          }
        }
      } catch {
        // Fall back to the native shell version when the web server is unavailable.
      }

      const desktopVersion = await getDesktopAppVersion().catch(() => null);
      if (!cancelled) setVersion(desktopVersion);
    };

    void fetchVersion();
    return () => {
      cancelled = true;
    };
  }, [open]);

  React.useEffect(() => {
    if (!open) {
      setDiagnosticsReport(null);
      setIsPreparingDiagnostics(false);
      return;
    }

    let cancelled = false;
    setIsPreparingDiagnostics(true);
    void buildDiagnosticLog()
      .then((report) => {
        if (cancelled) return;
        setDiagnosticsReport(report);
      })
      .catch((error) => {
        if (cancelled) return;
        console.error('Failed to prepare diagnostics:', error);
        setDiagnosticsReport(null);
      })
      .finally(() => {
        if (cancelled) return;
        setIsPreparingDiagnostics(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  const versionLabel = t('aboutDialog.pialoVersionLabel', {
    version: version === undefined ? VERSION_SLOT : version ?? t('settings.pialo.about.state.unknown'),
  });
  const [beforeVersion, afterVersion = ''] = versionLabel.split(VERSION_SLOT);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xs p-6">
        <div className="flex flex-col items-center text-center space-y-4">
          <AboutLogo />

          <div className="space-y-1">
            <h2 className="text-lg font-semibold">Pialo</h2>
            <div className="space-y-0.5 typography-meta text-muted-foreground">
              {version === undefined ? (
                <p className="flex items-center justify-center">
                  <span className="whitespace-pre">{beforeVersion}</span>
                  <Spinner className="size-3.5" />
                  <span className="whitespace-pre">{afterVersion}</span>
                </p>
              ) : <p>{versionLabel}</p>}
            </div>
          </div>

            <div className="pt-2">
              <button
                onClick={handleCopyDiagnostics}
                disabled={isCopyingDiagnostics || isPreparingDiagnostics || !diagnosticsReport}
                className={cn(
                  'typography-meta text-muted-foreground hover:text-foreground',
                  'underline-offset-2 hover:underline',
                  'disabled:opacity-50 disabled:cursor-not-allowed'
                )}
              >
                {copiedDiagnostics
                  ? t('aboutDialog.actions.diagnosticsCopied')
                  : isPreparingDiagnostics
                    ? t('aboutDialog.actions.preparingDiagnostics')
                    : t('aboutDialog.actions.copyDiagnostics')}
              </button>
            </div>

          <p className="typography-meta text-muted-foreground pt-2">
            {t('aboutDialog.footerNote')}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
};
