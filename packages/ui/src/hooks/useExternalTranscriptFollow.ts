import * as React from 'react';

const AUTO_FOLLOW_THRESHOLD_PX = 80;

export function useExternalTranscriptFollow(
  bodyRef: React.RefObject<HTMLElement | null>,
  state: 'loading' | 'ready' | 'error',
  messages: readonly unknown[],
): (event: React.UIEvent<HTMLDivElement>) => void {
  const stickToBottomRef = React.useRef(true);

  React.useEffect(() => {
    if (state !== 'ready') return;
    const element = bodyRef.current;
    if (element && stickToBottomRef.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [bodyRef, messages, state]);

  return React.useCallback((event: React.UIEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    stickToBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < AUTO_FOLLOW_THRESHOLD_PX;
  }, []);
}
