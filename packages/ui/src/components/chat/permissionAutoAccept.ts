import type { PermissionMode } from '@/stores/utils/permissionAutoAccept';

type PermissionModeApplyArgs = {
    permissionScopeSessionId: string | null;
    newSessionDraftOpen: boolean;
    setDraftPermissionMode: (mode: PermissionMode) => void;
    setSessionMode: (sessionId: string, mode: PermissionMode) => Promise<void>;
    onOpenSessionFirst: () => void;
    onToggleFailed: () => void;
};

export const applyPermissionMode = (args: PermissionModeApplyArgs, mode: PermissionMode): void => {
    const {
        permissionScopeSessionId,
        newSessionDraftOpen,
        setDraftPermissionMode,
        setSessionMode,
        onOpenSessionFirst,
        onToggleFailed,
    } = args;

    if (!permissionScopeSessionId) {
        if (!newSessionDraftOpen) {
            onOpenSessionFirst();
            return;
        }

        setDraftPermissionMode(mode);
        return;
    }

    void setSessionMode(permissionScopeSessionId, mode).catch(onToggleFailed);
};
