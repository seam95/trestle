import type { DesktopSettings } from '@/lib/desktop';

type SettingsKey = keyof DesktopSettings;

export const keysRejectedByEcho = (
  changes: Partial<DesktopSettings>,
  updated: DesktopSettings,
  previous: Partial<DesktopSettings>,
): Partial<DesktopSettings> => {
  const rejected: Partial<DesktopSettings> = {};
  // SAFETY: Object.keys over a Partial<DesktopSettings> yields exactly its keys.
  const keys = Object.keys(changes) as SettingsKey[];
  for (const key of keys) {
    const before = previous[key];
    if (before === undefined) continue;
    if (JSON.stringify(updated[key]) === JSON.stringify(changes[key])) continue;
    if (JSON.stringify(updated[key]) !== JSON.stringify(before)) continue;
    Object.assign(rejected, { [key]: changes[key] });
  }
  return rejected;
};
