import { subscribePialoEvents, type ControlStreamSyncEvent } from '@/lib/pialoEvents';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { seedGlobalSessionStatusFromHost } from './host-session-status-seed';

export const subscribeControlStreamSync = (
  runtimeKey: string,
  apply: (event: ControlStreamSyncEvent) => void,
): (() => void) => subscribePialoEvents((event) => {
  if (runtimeKey !== getRuntimeKey()) return;
  if (event.type === 'event-stream-ready') {
    void seedGlobalSessionStatusFromHost().catch(() => undefined);
  } else if (event.type === 'control-sync') {
    apply(event.event);
  }
});
