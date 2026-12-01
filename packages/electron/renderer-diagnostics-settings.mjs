import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const SETTINGS_FILENAME = 'renderer-diagnostics.json';

const storedSettingsSchema = z.object({
  enabled: z.boolean().catch(false).optional(),
  autoHeapSnapshots: z.boolean().catch(false).optional(),
}).catch({});

const enabledPatchSchema = z.object({ enabled: z.boolean() }).strict();
const autoHeapSnapshotsPatchSchema = z.object({ autoHeapSnapshots: z.boolean() }).strict();

export const DEFAULT_RENDERER_DIAGNOSTICS_SETTINGS = Object.freeze({
  enabled: false,
  autoHeapSnapshots: false,
});

export class RendererDiagnosticsSettingsError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'RendererDiagnosticsSettingsError';
    this.code = code;
  }
}

export const normalizeRendererDiagnosticsSettings = (raw) => {
  const parsed = storedSettingsSchema.safeParse(raw);
  const stored = parsed.success ? parsed.data : {};
  const enabled = stored.enabled === true;
  return {
    enabled,
    autoHeapSnapshots: enabled && stored.autoHeapSnapshots === true,
  };
};

export const resolveRendererDiagnosticsSettingsPath = (userDataDir) => (
  path.join(userDataDir, SETTINGS_FILENAME)
);

export const resolveRendererDiagnosticsDirectory = ({ userDataDir, logsDir, isolated }) => (
  path.join(isolated ? userDataDir : logsDir, 'renderer-diagnostics')
);

const applySettingsPatch = (current, patch) => {
  const candidate = patch ?? {};
  const enabledPatch = enabledPatchSchema.safeParse(candidate);
  const autoHeapSnapshotsPatch = autoHeapSnapshotsPatchSchema.safeParse(candidate);
  if (!enabledPatch.success && !autoHeapSnapshotsPatch.success) {
    throw new RendererDiagnosticsSettingsError('Exactly one known boolean switch is required', 'invalid');
  }
  if (enabledPatch.success) {
    const enabled = enabledPatch.data.enabled;
    return normalizeRendererDiagnosticsSettings({
      enabled,
      autoHeapSnapshots: enabled ? current.autoHeapSnapshots : false,
    });
  }
  const autoHeapSnapshots = autoHeapSnapshotsPatch.data.autoHeapSnapshots;
  if (autoHeapSnapshots && !current.enabled) {
    throw new RendererDiagnosticsSettingsError(
      'Automatic heap snapshots need continuous diagnostics',
      'auto-requires-enabled',
    );
  }
  return normalizeRendererDiagnosticsSettings({ ...current, autoHeapSnapshots });
};

export const createRendererDiagnosticsSettingsStore = ({
  filePath,
  readFileSync = fs.readFileSync,
  writeJsonFile,
}) => {
  let loaded = false;
  let current = DEFAULT_RENDERER_DIAGNOSTICS_SETTINGS;
  let mutationChain = Promise.resolve();

  const load = () => {
    if (loaded) return;
    loaded = true;
    try {
      current = normalizeRendererDiagnosticsSettings(JSON.parse(readFileSync(filePath, 'utf8')));
    } catch {
      current = DEFAULT_RENDERER_DIAGNOSTICS_SETTINGS;
    }
  };

  const read = () => {
    load();
    return { ...current };
  };

  const update = (patch) => {
    const run = mutationChain.then(async () => {
      load();
      const next = applySettingsPatch(current, patch);
      await writeJsonFile(filePath, next);
      current = next;
      return { ...current };
    });
    mutationChain = run.catch(() => {});
    return run;
  };

  return { read, update };
};
