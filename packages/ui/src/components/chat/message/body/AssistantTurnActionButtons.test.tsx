import React from 'react';
import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { I18nProvider } from '@/lib/i18n';
import { AssistantTurnActionButtons } from './AssistantTurnActionButtons';

const render = (onForkFromHere?: () => void) => renderToStaticMarkup(
  <I18nProvider>
    <AssistantTurnActionButtons
      onCopyFooter={() => undefined}
      onForkFromHere={onForkFromHere}
      hasCopyableText
      isTouchContext={false}
      isFooterTTSPlaying={false}
      stopFooterTTS={() => undefined}
      turnId="turn-1"
      onToggleContextPin={undefined}
      contextPinned={undefined}
      contextPinPending={undefined}
      footerMenuActions={[]}
    />
  </I18nProvider>,
);

describe('AssistantTurnActionButtons', () => {
  test('places the fork action right after the copy action', () => {
    const markup = render(() => undefined);
    const copyIndex = markup.indexOf('aria-label="Copy message text"');
    const forkIndex = markup.indexOf('aria-label="Fork from this message"');
    expect(copyIndex).toBeGreaterThanOrEqual(0);
    expect(forkIndex).toBeGreaterThan(copyIndex);
    const copyEnd = markup.indexOf('</button>', copyIndex);
    expect(copyEnd).toBeGreaterThan(copyIndex);
    expect(markup.lastIndexOf('<button', forkIndex)).toBe(copyEnd + '</button>'.length);
    expect(markup).toContain('href="#tr-fork"');
  });

  test('leaves the fork action out when the reply cannot be forked', () => {
    const markup = render(undefined);
    expect(markup).not.toContain('aria-label="Fork from this message"');
  });
});
