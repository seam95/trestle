import { z } from 'zod';
import type { SubsessionNewTaskPrompt } from '@pialo/contracts';

import type { SettingsDocument } from './settings-helpers.js';

const subsessionNewTaskPromptSchema = z.enum(['ask', 'here', 'new_session']);

export const subsessionSettingsOf = (
  candidate: SettingsDocument,
): Partial<{ subsessionNewTaskPrompt: SubsessionNewTaskPrompt }> => {
  const parsed = subsessionNewTaskPromptSchema.safeParse(candidate.subsessionNewTaskPrompt);
  return parsed.success ? { subsessionNewTaskPrompt: parsed.data } : {};
};

export const readSubsessionNewTaskPrompt = async (
  readSettings: () => Promise<SettingsDocument | null>,
): Promise<SubsessionNewTaskPrompt> => {
  const settings = await readSettings();
  return subsessionSettingsOf(settings ?? {}).subsessionNewTaskPrompt ?? 'ask';
};
