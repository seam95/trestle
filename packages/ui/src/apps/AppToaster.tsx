import { Toaster } from '@/components/ui/sonner';

const TOAST_TOP_OFFSET = 'calc(var(--tr-header-height, 56px) + 0.75rem)';

export function AppToaster() {
  return (
    <Toaster
      position="top-center"
      centerOn="[data-chat-area]"
      offset={{ top: TOAST_TOP_OFFSET }}
      mobileOffset={{ top: TOAST_TOP_OFFSET }}
    />
  );
}
