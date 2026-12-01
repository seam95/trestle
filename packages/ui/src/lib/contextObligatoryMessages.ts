import type { Metadata, Session } from '@/lib/pi/model';

type SessionMetadataRecord = Metadata;
const getSessionMetadata = (session: Session | null | undefined): SessionMetadataRecord => session?.metadata ?? {};

export type ContextObligatoryMessage = {
  id: string;
  createdAt: number;
  role: 'user' | 'assistant';
  sessionID?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));

export const getContextObligatoryMessages = (
  session: Session | null | undefined,
): ContextObligatoryMessage[] => {
  const pialo = getSessionMetadata(session).pialo;
  if (!isRecord(pialo) || !Array.isArray(pialo.context_obligatory_messages)) return [];

  return pialo.context_obligatory_messages
    .filter((value): value is ContextObligatoryMessage => {
      if (!isRecord(value)
        || typeof value.id !== 'string'
        || typeof value.createdAt !== 'number'
        || !Number.isFinite(value.createdAt)
        || (value.role !== 'user' && value.role !== 'assistant')) return false;
      if (!session?.id) return false;
      if (!session.parentID) return true;
      if (typeof value.sessionID === 'string') return value.sessionID === session.id;
      const created = session.time?.created;
      return typeof created === 'number' && Number.isFinite(created) && value.createdAt > created;
    })
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
};

export const withContextObligatoryMessage = (
  metadata: SessionMetadataRecord,
  message: ContextObligatoryMessage,
  pinned: boolean,
  sessionID = message.sessionID,
): SessionMetadataRecord => {
  if (pinned && !sessionID) throw new Error('sessionID is required to pin a message');
  const pialo = isRecord(metadata.pialo) ? metadata.pialo : {};
  const current = Array.isArray(pialo.context_obligatory_messages)
    ? pialo.context_obligatory_messages.filter((value): value is ContextObligatoryMessage =>
      isRecord(value) && typeof value.id === 'string')
    : [];
  const withoutMessage = current.filter((value) => value.id !== message.id);
  const nextMessages = pinned ? [...withoutMessage, { ...message, sessionID }] : withoutMessage;

  return {
    ...metadata,
    pialo: {
      ...pialo,
      context_obligatory_messages: nextMessages,
    },
  };
};
