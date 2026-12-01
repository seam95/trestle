import type { SettingsSearchItem } from './search';

export const AGENT_SEARCH_ITEMS: readonly SettingsSearchItem[] = [
  {
    id: 'agents.list',
    page: 'agents',
    titleKey: 'settings.page.agents.title',
    keywords: ['agents', 'agent', 'roles', 'role', 'subagents', 'subagent', 'delegation', 'instructions'],
  },
  {
    id: 'agents.create',
    page: 'agents',
    titleKey: 'settings.agents.create',
    keywords: ['agents', 'agent', 'roles', 'role', 'subagents', 'subagent', 'subagent role', 'prompt', 'model', 'new'],
  },
];
