import React from 'react';
import { getRegisteredRuntimeAPIs } from '@/contexts/runtimeAPIRegistry';
import { toast } from '@/components/ui';
import { isDesktopShell, isWebRuntime } from '@/lib/desktop';
import { captureRuntimeInstance, getRuntimeKey } from '@/lib/runtime-switch';
import { subscribePialoEvents } from '@/lib/pialoEvents';
import { useUIStore } from '@/stores/useUIStore';

const isFocused = () => {
  if (!globalThis.document) return true;
  return document.visibilityState === 'visible' && document.hasFocus();
};

const notificationToastId = (kind?: string, title?: string, body?: string, tag?: string) => {
  if (tag) return tag;
  const fallback = [kind, title, body].filter(Boolean).join('|');
  return fallback || undefined;
};

const showPluginToast = (payload: { kind?: string; title?: string; body?: string; tag?: string }) => {
  if (payload.kind !== 'plugin' || !payload.title) return;
  toast.info(payload.title, {
    id: notificationToastId(payload.kind, payload.title, payload.body, payload.tag),
    description: payload.body,
  });
};

const shouldShowPluginToast = (payload: { kind?: string; showWhenFocused?: boolean }, focused: boolean) => (
  payload.kind === 'plugin' && focused && payload.showWhenFocused === true
);

export const useWebNotificationStream = (options?: { enabled?: boolean }) => {
  const enabled = options?.enabled ?? true;

  React.useEffect(() => {
    if (!enabled || !globalThis.window) {
      return;
    }
    return subscribePialoEvents((event) => {
      if (event.type === 'notification-cleared') {
        const isCurrent = captureRuntimeInstance();
        void globalThis.navigator?.serviceWorker?.getRegistration()
          .then((registration) => registration?.getNotifications())
          .then((shown) => {
            if (!isCurrent()) return;
            for (const notification of shown ?? []) {
              if (event.tags.includes(notification.tag)) notification.close();
            }
          }).catch(() => undefined);
        return;
      }
      if (event.type !== 'notification') return;
      const runtimeKey = getRuntimeKey();
      if (isDesktopShell() ? runtimeKey === 'local' : !isWebRuntime()) return;
      if (event.payload.kind === 'share-answer' && event.payload.toastOnly === true) return;
      const settings = useUIStore.getState();
      if (!settings.nativeNotificationsEnabled) return;
      const focused = isFocused();
      if (shouldShowPluginToast(event.payload, focused)) {
        showPluginToast(event.payload);
        return;
      }
      if (event.payload.requireHidden !== false && focused) return;

      const apis = getRegisteredRuntimeAPIs();
      void apis?.notifications?.notifyAgentCompletion({ ...event.payload, runtimeKey }).catch((error) => {
        console.warn('[notifications] failed to dispatch UI notification', error);
      });
    });
  }, [enabled]);
};
