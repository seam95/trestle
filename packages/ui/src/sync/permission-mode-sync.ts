import { getRuntimeKey } from '@/lib/runtime-switch';
import { subscribePialoEvents, type PermissionPolicySyncEvent } from '@/lib/pialoEvents';
import { usePermissionStore } from '@/stores/permissionStore';

export const subscribePermissionPolicySync = (
  runtimeKey: string,
  apply: (event: PermissionPolicySyncEvent) => void,
): (() => void) => subscribePialoEvents((event) => {
  if (runtimeKey !== getRuntimeKey()) return;
  const permissions = usePermissionStore.getState();
  if (event.type === 'event-stream-ready') {
    void permissions.hydrate().catch(() => undefined);
  } else if (event.type === 'permission-policy') {
    apply(event.event);
  }
});
