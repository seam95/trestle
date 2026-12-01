import React from 'react';

import type { Message, Part } from '@/lib/pi/model';
import { useI18n } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import ChatMessage from '../ChatMessage';
import { ChatTranscriptDirectoryContext } from '../chatColumnSession';
import { ChatSurfaceProvider } from '../ChatSurfaceContext';
import { useExternalTranscriptFocus } from '@/hooks/useExternalTranscriptFocus';
import { useExternalTranscriptFollow } from '@/hooks/useExternalTranscriptFollow';

export type ExternalTranscriptState = 'loading' | 'ready' | 'error';

export type ExternalTranscript = {

  sessionKey: string;
  sessionId: string;
  messages: Array<{ info: Message; parts: Part[] }>;
  state: ExternalTranscriptState;
  sessionIsWorking: boolean;
  directory?: string | null;
  onRetry: () => void;

  focusEntryId?: string | null;
  focusQuery?: string | null;
};

type ExternalTranscriptViewProps = {
  transcript: ExternalTranscript;
};

export const ExternalTranscriptView: React.FC<ExternalTranscriptViewProps> = ({ transcript }) => {
  const { t } = useI18n();
  const bodyRef = React.useRef<HTMLDivElement | null>(null);
  const contentRef = React.useRef<HTMLDivElement | null>(null);

  const handleScroll = useExternalTranscriptFollow(bodyRef, transcript.state, transcript.messages);
  useExternalTranscriptFocus(contentRef, transcript.focusEntryId, transcript.focusQuery, transcript.messages);

  if (transcript.state === 'error') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <Icon name="error-warning" className="size-8 text-muted-foreground" />
        <p className="typography-meta text-muted-foreground">{t('chat.container.sessionLoadError.title')}</p>
        <Button type="button" size="sm" variant="secondary" onClick={transcript.onRetry}>
          <Icon name="refresh" className="size-3.5" />
          {t('chat.container.sessionLoadError.retry')}
        </Button>
      </div>
    );
  }

  if (transcript.state === 'loading' && transcript.messages.length === 0) {
    return (
      <div className="flex h-full items-center justify-center gap-2 px-6 text-muted-foreground">
        <Icon name="loader-4" className="size-4 animate-spin" />
        <span className="typography-meta">{t('common.loading')}</span>
      </div>
    );
  }

  return (
    <ChatSurfaceProvider mode="peek">
      <ChatTranscriptDirectoryContext.Provider value={transcript.directory ?? null}>
        <ScrollableOverlay
          ref={bodyRef}
          onScroll={handleScroll}
          useScrollShadow
          scrollShadowSize={32}
          data-scroll-shadow="true"
          data-selection-menu-boundary="true"
          outerClassName="h-full min-h-0"
          className="px-3 py-2"
          disableHorizontal
        >
          <div ref={contentRef} className="flex flex-col gap-1">
            {transcript.messages.map((record, index) => (
              <ChatMessage
                key={`${transcript.sessionKey}:${record.info.id}`}
                message={record}
                nextMessage={transcript.messages[index + 1]}
                isInActiveTurn={transcript.sessionIsWorking && index === transcript.messages.length - 1}
                activeStreamingPhase={transcript.sessionIsWorking && index === transcript.messages.length - 1 ? 'streaming' : null}
              />
            ))}
          </div>
        </ScrollableOverlay>
      </ChatTranscriptDirectoryContext.Provider>
    </ChatSurfaceProvider>
  );
};
