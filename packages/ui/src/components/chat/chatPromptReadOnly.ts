import type { Session } from '@/lib/pi/model';
import { isSubagentChildSession } from '@/lib/chat/subagentList';
import { isOperatorChildSession } from '@/lib/sessionOperatorChild';

export const resolveChatPromptReadOnly = (
    session: Session | null | undefined,
    readOnly: boolean,
    ownFolderAdmitted = true,
): boolean => {
    if (!ownFolderAdmitted) return true;
    if (isOperatorChildSession(session)) return true;
    if (isSubagentChildSession(session)) {
        return true;
    }

    return readOnly;
};
