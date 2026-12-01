import type { ComponentType } from 'react';

import type { SettingsPageSlug } from '@/lib/settings/metadata';

import { AgentsPage } from '@/components/sections/agents/AgentsPage';
import { BehaviorPage } from '@/components/sections/behavior/BehaviorPage';
import { McpSettingsPage } from '@/components/sections/mcp/McpSettingsPage';
import { PluginsPage } from '@/components/sections/plugins/PluginsPage';
import { ProvidersPage } from '@/components/sections/providers/ProvidersPage';
import { SkillsPage } from '@/components/sections/skills/SkillsPage';

export const SETTINGS_HOST_PAGES: ReadonlyMap<SettingsPageSlug, ComponentType> = new Map([
  ['behavior', BehaviorPage],
  ['providers', ProvidersPage],
  ['agents', AgentsPage],
  ['skills.installed', SkillsPage],
  ['mcp', McpSettingsPage],
  ['plugins', PluginsPage],
]);
