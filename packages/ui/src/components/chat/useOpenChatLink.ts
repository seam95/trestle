import React from 'react';

import { openExternalUrl } from '@/lib/url';

export function useOpenChatLink(_directory: string) {
  return React.useCallback((url: string) => {
    void openExternalUrl(url);
  }, []);
}
