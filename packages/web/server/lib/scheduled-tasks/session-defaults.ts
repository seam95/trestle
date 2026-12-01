import type { JsonValue } from '../shared/json-values.js';
import type { HostDefaultModelSetting } from '@pialo/contracts';
import { readDefaultModelSetting } from '../pi/settings-view.js';

export interface SessionDefaultSettings {
  defaultModel?: string;
  defaultVariant?: string;
  projects?: JsonValue;
}

const splitModel = (value: string | undefined) => {
  const text = value?.trim() ?? '';
  const slash = text.indexOf('/');
  if (slash <= 0 || slash === text.length - 1) return null;
  return { providerID: text.slice(0, slash), modelID: text.slice(slash + 1) };
};

const text = (value: string | undefined) => (value?.trim() ? value.trim() : null);

export const resolveSessionDefaults = ({ settings, project, host }: {
  settings?: SessionDefaultSettings | null;
  project?: SessionDefaultSettings | null;
  host?: HostDefaultModelSetting;
}) => {
  const projectModel = splitModel(project?.defaultModel);
  const globalModel = host?.configured
    ? (host.model ? { providerID: host.model.provider, modelID: host.model.id } : null)
    : splitModel(settings?.defaultModel);
  const model = projectModel ?? globalModel;
  const globalVariant = host?.thinkingLevel ?? (host?.configured ? null : text(settings?.defaultVariant));
  const variant = projectModel ? text(project?.defaultVariant) : globalModel ? globalVariant : null;
  return {
    providerID: model?.providerID ?? null,
    modelID: model?.modelID ?? null,
    variant,
  };
};

export const createSessionDefaultsResolver = ({
  readSettings,
  sanitizeProjects,
}: {
  readSettings: () => Promise<SessionDefaultSettings | null>;
  sanitizeProjects: (value: JsonValue) => Array<SessionDefaultSettings & { id: string }>;
}) => async (projectID: string) => {
  const settings = await readSettings().catch(() => null);
  const project = sanitizeProjects(settings?.projects ?? []).find((entry) => entry.id === projectID) ?? null;
  if (splitModel(project?.defaultModel)) return resolveSessionDefaults({ project });
  return resolveSessionDefaults({ settings, project, host: readDefaultModelSetting() });
};
