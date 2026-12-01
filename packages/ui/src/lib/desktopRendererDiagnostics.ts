import { z } from 'zod';

import { canUseElectronDesktopIPC, invokeDesktop, isDesktopLocalOriginActive } from '@/lib/desktop';
import { notifyRendererDiagnosticsSettingsChanged } from '@/lib/desktopDiagnosticsBridge';

export type RendererDiagnosticsSettings = {
  enabled: boolean;
  autoHeapSnapshots: boolean;
};

export type RendererDiagnosticsWriteFailure =
  | 'unavailable'
  | 'invalid'
  | 'auto-requires-enabled'
  | 'write-failed'
  | 'bad-response';

export type RendererDiagnosticsWriteResult =
  | { ok: true; settings: RendererDiagnosticsSettings }
  | { ok: false; reason: RendererDiagnosticsWriteFailure; settings: RendererDiagnosticsSettings | null };

export const rendererDiagnosticsSettingsSchema = z.object({
  enabled: z.boolean(),
  autoHeapSnapshots: z.boolean(),
});

const captureStatusSchema = z.enum([
  'completed',
  'cancelled',
  'busy',
  'denied',
  'disabled',
  'timeout',
  'too-large',
  'queue-overflow',
  'quota',
  'disk',
  'debugger-busy',
  'snapshot-failed',
  'failed',
  'unavailable',
]);

const captureSchema = z.object({
  status: captureStatusSchema,
  reason: z.string().optional(),
  filePath: z.string().optional(),
});

type RendererDiagnosticsCaptureWire = z.infer<typeof captureSchema>;

export type RendererDiagnosticsCaptureResult = RendererDiagnosticsCaptureWire;

const writeSchema = z.object({
  ok: z.boolean(),
  reason: z.enum(['invalid', 'auto-requires-enabled', 'write-failed']).optional(),
  settings: rendererDiagnosticsSettingsSchema.optional(),
});

type RendererDiagnosticsWriteWire = z.infer<typeof writeSchema>;

const canUseRendererDiagnostics = (): boolean => (
  canUseElectronDesktopIPC() && isDesktopLocalOriginActive()
);

export const getRendererDiagnosticsSettings = async (): Promise<RendererDiagnosticsSettings | null> => {
  if (!canUseRendererDiagnostics()) return null;
  try {
    const parsed = rendererDiagnosticsSettingsSchema.safeParse(
      await invokeDesktop<RendererDiagnosticsSettings>('desktop_get_renderer_diagnostics'),
    );
    return parsed.success ? parsed.data : null;
  } catch (error) {
    console.warn('Failed to read renderer diagnostics settings', error);
    return null;
  }
};

export const setRendererDiagnosticsSettings = async (
  patch: { enabled: boolean } | { autoHeapSnapshots: boolean },
): Promise<RendererDiagnosticsWriteResult> => {
  if (!canUseRendererDiagnostics()) {
    return { ok: false, reason: 'unavailable', settings: null };
  }
  try {
    const parsed = writeSchema.safeParse(
      await invokeDesktop<RendererDiagnosticsWriteWire>('desktop_set_renderer_diagnostics', patch),
    );
    if (!parsed.success) return { ok: false, reason: 'bad-response', settings: null };
    if (!parsed.data.ok) {
      return {
        ok: false,
        reason: parsed.data.reason ?? 'write-failed',
        settings: parsed.data.settings ?? null,
      };
    }
    if (!parsed.data.settings) return { ok: false, reason: 'bad-response', settings: null };
    notifyRendererDiagnosticsSettingsChanged(parsed.data.settings);
    return { ok: true, settings: parsed.data.settings };
  } catch (error) {
    console.warn('Failed to write renderer diagnostics settings', error);
    return { ok: false, reason: 'write-failed', settings: null };
  }
};

export const createRendererHeapSnapshot = async (): Promise<RendererDiagnosticsCaptureResult> => {
  if (!canUseRendererDiagnostics()) return { status: 'unavailable' };
  try {
    const parsed = captureSchema.safeParse(
      await invokeDesktop<RendererDiagnosticsCaptureWire>('desktop_create_renderer_heap_snapshot'),
    );
    return parsed.success ? parsed.data : { status: 'failed' };
  } catch (error) {
    console.warn('Failed to create a renderer heap snapshot', error);
    return { status: 'failed' };
  }
};

export const openRendererDiagnosticsFolder = async (): Promise<boolean> => {
  if (!canUseRendererDiagnostics()) return false;
  try {
    return z.boolean().parse(await invokeDesktop('desktop_open_renderer_diagnostics_folder'));
  } catch (error) {
    console.warn('Failed to open the renderer diagnostics folder', error);
    return false;
  }
};
