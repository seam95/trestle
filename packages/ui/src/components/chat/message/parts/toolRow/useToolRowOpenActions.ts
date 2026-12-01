import React from 'react';
import { useMobileAppActions } from '@/apps/mobileAppContext';
import type { Metadata, ToolInput, ToolPart as ToolPartType } from '@/lib/pi/model';
import { useUIStore } from '@/stores/useUIStore';
import { toAbsoluteFilePath } from '@/lib/path-utils';
import { hasTextSelectionInside } from '@/lib/textSelection';
import { resolveToolQuickOpenTarget } from '../toolDiffUtils';

export const useToolRowOpenActions = ({
    part,
    normalizedPartTool,
    input,
    metadata,
    currentDirectory,
    isTaskTool,
    onToggle,
}: {
    part: ToolPartType;
    normalizedPartTool: string;
    input: ToolInput | undefined;
    metadata: Metadata | undefined;
    currentDirectory: string;
    isTaskTool: boolean;
    onToggle: (toolId: string) => void;
}) => {
    const mobileActions = useMobileAppActions();

    const handleMainRowClick = (event: React.MouseEvent<HTMLDivElement>) => {
        if (hasTextSelectionInside(event.currentTarget)) return;
        onToggle(part.id);
    };

    const handleMainKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (event.target !== event.currentTarget) return;
        if (event.key !== 'Enter' && event.key !== ' ') {
            return;
        }
        event.preventDefault();
        onToggle(part.id);
    };

    const quickOpenTarget = React.useMemo<{ absolutePath: string; line?: number } | null>(() => {
        if (isTaskTool) return null;
        const toolName = normalizedPartTool || part.tool;
        const target = resolveToolQuickOpenTarget(toolName, input, metadata);
        if (!target) return null;
        return {
            absolutePath: toAbsoluteFilePath(currentDirectory, target.filePath),
            line: target.line,
        };
    }, [isTaskTool, normalizedPartTool, part.tool, input, metadata, currentDirectory]);

    const openQuickTarget = () => {
        if (!quickOpenTarget) return;
        const { absolutePath, line } = quickOpenTarget;
        const uiStore = useUIStore.getState();
        if (typeof line === 'number' && Number.isFinite(line)) {
            uiStore.openContextFileAtLine(currentDirectory, absolutePath, Math.max(1, Math.trunc(line)), 1);
        } else {
            uiStore.openContextFile(currentDirectory, absolutePath);
        }
        mobileActions?.openFiles();
    };

    const handleQuickOpen = (event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        openQuickTarget();
    };

    return { handleMainRowClick, handleMainKeyDown, quickOpenTarget, handleQuickOpen };
};
