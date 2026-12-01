import React from 'react';
import { useUIStore } from '@/stores/useUIStore';

export function useProjectKnowledgePlanRequest({
    projectContextId,
    canOpen,
    onOpen,
}: {
    projectContextId: string | null;
    canOpen: boolean;
    onOpen: (planId: string) => void;
}): void {
    const request = useUIStore((state) => state.projectKnowledgePlanRequest);
    const clearRequest = useUIStore((state) => state.clearProjectKnowledgePlanRequest);
    const planId = request && projectContextId && request.projectContextId === projectContextId ? request.planId : null;

    React.useEffect(() => {
        if (!planId || !canOpen) return;
        onOpen(planId);
        clearRequest();
    }, [canOpen, clearRequest, onOpen, planId]);
}
