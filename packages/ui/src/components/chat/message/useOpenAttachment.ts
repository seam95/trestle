import React from 'react';

import { useMobileAppActions } from '@/apps/mobileAppContext';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import type { AttachmentOpenTarget } from '@/lib/messages/attachmentPreview';
import { getDirectoryForFilePath } from '@/lib/path-utils';
import { useUIStore } from '@/stores/useUIStore';
import type { ToolPopupContent } from './types';
import { openExternalUrl } from '@/lib/url';

export function useOpenAttachment(onShowPopup: ((content: ToolPopupContent) => void) | undefined) {
    const mobileActions = useMobileAppActions();
    const effectiveDirectory = useEffectiveDirectory();

    return React.useCallback((target: AttachmentOpenTarget, _event?: { metaKey: boolean; ctrlKey: boolean }) => {
        if (target.kind === 'external') {
            void openExternalUrl(target.url);
            return;
        }
        if (target.kind === 'popup') {
            onShowPopup?.(target.popup);
            return;
        }
        const directory = effectiveDirectory || getDirectoryForFilePath(effectiveDirectory, target.path);
        useUIStore.getState().openContextFile(directory, target.path);
        mobileActions?.openFiles();
    }, [effectiveDirectory, mobileActions, onShowPopup]);
}
