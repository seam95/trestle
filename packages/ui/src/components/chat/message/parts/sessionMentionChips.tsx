import React from 'react';

import { readContextPart } from '@/lib/messages/contextParts';
import type { Part } from '@/lib/pi/model';
import { sessionLinkKey } from '@/lib/sessionLinks';
import { sessionMentionChip, type SessionMentionChip } from '@/lib/messages/sessionMentionChip';

export type SessionMentionChips = ReadonlyMap<string, SessionMentionChip>;

const NO_CHIPS: SessionMentionChips = new Map();

export function sessionMentionChipsOf(parts: readonly Part[]): SessionMentionChips {
    let chips: Map<string, SessionMentionChip> | null = null;
    for (const part of parts) {
        const payload = readContextPart(part);
        if (payload?.kind !== 'session' && payload?.kind !== 'session-message') continue;
        chips ??= new Map();
        chips.set(sessionLinkKey({ sessionId: payload.sessionId, messageId: payload.messageId ?? null }), sessionMentionChip(payload));
    }
    return chips ?? NO_CHIPS;
}

export const SessionMentionChipsContext = React.createContext<SessionMentionChips>(NO_CHIPS);
