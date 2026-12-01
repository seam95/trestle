import type { AgentSession } from '@earendil-works/pi-coding-agent';

export function activateLoadedCodemode(session: AgentSession): void {
  const loaded = session.getAllTools().some((tool) => tool.name === 'codemode');
  if (!loaded) return;
  const active = session.getActiveToolNames();
  if (active.includes('codemode')) return;
  if (session.settingsManager.getSettings().defaultTools?.includes('-codemode') === true) return;
  session.setActiveToolsByName([...active, 'codemode']);
}
