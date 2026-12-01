import type { I18nKey } from '@/lib/i18n/store';
import type { SettingsPageSlug } from './metadata';

const SETTINGS_PAGE_TITLE_KEYS = {
  home: 'settings.view.home.title',
  general: 'settings.page.general.title',
  projects: 'settings.page.projects.title',
  'remote-access': 'settings.page.remoteAccess.title',
  providers: 'settings.page.providers.title',
  'web-search': 'settings.page.webSearch.title',
  behavior: 'settings.page.behavior.title',
  commands: 'settings.page.commands.title',
  mcp: 'settings.page.mcp.title',
  plugins: 'settings.page.plugins.title',
  agents: 'settings.page.agents.title',
  'skills.installed': 'settings.page.skills.title',
  'skills.catalog': 'settings.page.skillsCatalog.title',
  appearance: 'settings.page.appearance.title',
  chat: 'settings.page.chat.title',
  shortcuts: 'settings.page.shortcuts.title',
  voice: 'settings.page.voice.title',
  about: 'settings.page.about.title',
} satisfies Record<SettingsPageSlug, I18nKey>;

export const settingsPageTitleKey = (slug: SettingsPageSlug): I18nKey => SETTINGS_PAGE_TITLE_KEYS[slug];
