import React from 'react';

import { SortableTabsStrip, type SortableTabsStripItem } from '@/components/ui/sortable-tabs-strip';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SettingsNewBadge } from '@/components/sections/shared/SettingsSection';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { ChatSettings } from './ChatSettings';
import { DefaultsSettings, SessionContextSettings } from './DefaultsSettings';
import { SessionRetentionSettings } from './SessionRetentionSettings';
import { isKnownChatSettingsTab, settingsTabAnchors, type ChatSettingsTab } from '@/lib/settings/pageTabs';
import { useSettingsTabsStore } from '@/stores/settingsTabsStore';

const TAB_LABEL_KEYS = {
  messages: 'settings.layout.chat.tab.messagesAndComposer',
  sessions: 'settings.layout.chat.tab.sessions',
} as const satisfies Record<ChatSettingsTab, I18nKey>;

const useRuntimeEndpointEpoch = (): number => {
  const [epoch, setEpoch] = React.useState(0);

  React.useEffect(() => subscribeRuntimeEndpointChanged(() => setEpoch((current) => current + 1)), []);

  return epoch;
};

export const ChatAndSessionsPage: React.FC = () => {
  const { t } = useI18n();
  const runtimeEndpointEpoch = useRuntimeEndpointEpoch();
  const storedTab = useSettingsTabsStore((state) => state.chat);
  const setTab = useSettingsTabsStore((state) => state.setChatTab);

  const tabs = React.useMemo<SortableTabsStripItem[]>(
    () => (Object.keys(TAB_LABEL_KEYS) as ChatSettingsTab[]).map((id) => ({
      id,
      label: t(TAB_LABEL_KEYS[id]),
      accessory: <SettingsNewBadge items={settingsTabAnchors('chat', id)} />,
    })),
    [t],
  );

  return (
    <SettingsPageLayout
      title={t('settings.page.chat.title')}
      namedBySidebar
      showSaveStatus
      className="pialo-page-body"
    >
      <div className="mb-6">
        <SortableTabsStrip
          items={tabs}
          activeId={storedTab}
          onSelect={(id) => {
            if (isKnownChatSettingsTab(id)) setTab(id);
          }}
          layoutMode="scrollable"
          variant="active-pill"
          intrinsicWidth
          pillSize="form"
          className="h-8 w-fit max-w-[32rem]"
        />
      </div>

      {storedTab === 'messages' ? <ChatSettings /> : null}

      {storedTab === 'sessions' ? (
        <>
          <DefaultsSettings key={`defaults-${runtimeEndpointEpoch}`} />
          <SessionRetentionSettings />
          <SessionContextSettings key={`context-${runtimeEndpointEpoch}`} />
        </>
      ) : null}
    </SettingsPageLayout>
  );
};
