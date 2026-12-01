import { useI18n } from '@/lib/i18n';
import { isInvisibleText } from '@/lib/invisibleText';
import { getToolDescription, toolDisplayName } from '../../message/parts/toolRow/toolDescriptions';
import { isStandaloneTool } from '../../message/parts/toolRenderUtils';
import type { TurnRecord } from './types';

export function currentTurnWorkStep(
    turn: TurnRecord,
    showReasoning: boolean,
    t: ReturnType<typeof useI18n>['t'],
): { readonly key: string; readonly detail: string } | undefined {
    for (let index = turn.activityParts.length - 1; index >= 0; index -= 1) {
        const { part } = turn.activityParts[index];
        if (part.type === 'tool' && !isStandaloneTool(part.tool)
            && (part.state.status === 'running' || part.state.status === 'pending')) {
            const detail = getToolDescription(part, part.state, '', t) || toolDisplayName(part.tool, t);
            return detail ? { key: part.id, detail } : undefined;
        }
        if (part.type === 'reasoning' && showReasoning && part.time?.end === undefined && !isInvisibleText(part.text)) {
            const line = part.text.trimStart().slice(0, 160).split('\n', 1)[0];
            if (line && !isInvisibleText(line)) return { key: part.id, detail: line };
        }
    }
    return undefined;
}
