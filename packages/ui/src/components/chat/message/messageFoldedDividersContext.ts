import { createContext } from 'react';
import type { FoldedActivityGroup } from '../lib/turns/foldedReplyDividers';

export interface FoldedReplyDividersContextValue {
    readonly dividers: ReadonlyMap<string, FoldedActivityGroup>;
    readonly turnOpen: boolean;
}

export const MessageFoldedDividersContext = createContext<FoldedReplyDividersContextValue | null>(null);
