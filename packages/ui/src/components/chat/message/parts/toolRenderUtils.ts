import { isNavigationTool, isSubagentTool, type ToolName } from '@/lib/pi/tools';

export const isExpandableTool = (toolName: ToolName): boolean => {
    return !isStaticTool(toolName);
};

export const isStandaloneTool = (toolName: ToolName): boolean => {
    return isSubagentTool(toolName);
};

export const isStaticTool = (toolName: ToolName): boolean => isNavigationTool(toolName);
