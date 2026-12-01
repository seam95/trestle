import React from 'react';
import type { McpStatusSnapshot } from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';
import { normalizePath } from '@/lib/pathNormalization';
import { captureRuntimeInstance } from '@/lib/runtime-switch';

export function useMcpStatusSnapshot(directory: string | null): McpStatusSnapshot | null {
  const [reading, setReading] = React.useState<{ directory: string | null; status: McpStatusSnapshot } | null>(null);

  React.useEffect(() => {
    const isCurrentRuntime = captureRuntimeInstance();
    let active = true;
    let revision = 0;
    const publish = (status: McpStatusSnapshot) => {
      if (active && isCurrentRuntime()) setReading({ directory, status });
    };
    const refresh = () => {
      const request = ++revision;
      void piClient.mcpStatus(directory).then((status) => {
        if (request === revision) publish(status);
      }).catch(() => undefined);
    };

    const unsubscribe = piClient.subscribePushes((push) => {
      const payload = push.data;
      if (push.channel !== 'mcp.status' || !payload || !('directory' in payload) || !('status' in payload)) return;
      if (payload.directory === null && directory !== null) {
        refresh();
        return;
      }
      if (normalizePath(payload.directory) !== normalizePath(directory)) return;
      revision += 1;
      publish(payload.status);
    });
    const unsubscribeConnection = piClient.subscribeStatus((status) => {
      if (status === 'open') refresh();
    });
    refresh();

    return () => {
      active = false;
      unsubscribe();
      unsubscribeConnection();
    };
  }, [directory]);

  return reading?.directory === directory ? reading.status : null;
}
