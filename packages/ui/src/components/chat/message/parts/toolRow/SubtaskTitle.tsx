import React from 'react';
import { cn } from '@/lib/utils';
import { HoverTooltip } from '@/components/ui/row-tooltip';
import { useOpenSubtask } from './useOpenSubtask';

export const SubtaskTitle: React.FC<{
    sessionId: string;
    parentSessionId?: string;
    isPiSubagent?: boolean;
    isPiSubsession?: boolean;
    agent: string | undefined;
    isMobile: boolean;
    isError?: boolean;
    children: React.ReactNode;
}> = ({ sessionId, parentSessionId, isPiSubagent, isPiSubsession, agent, isMobile, isError = false, children }) => {
    const { label, openSubtask } = useOpenSubtask({
        sessionId,
        parentSessionId,
        isPiSubagent,
        isPiSubsession,
        agent,
        isMobile,
    });

    return (
        <HoverTooltip label={label}>
            <button
                type="button"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={openSubtask}
                className={cn(
                    'min-w-0 flex-shrink-0 rounded-sm text-start transition-colors',
                    isError ? 'text-[var(--status-error)]' : 'text-[var(--tools-description)] hover:text-[var(--tools-title)]',
                )}
            >
                {children}
            </button>
        </HoverTooltip>
    );
};
