import type { SessionMetadata } from './session-metadata-store.js';
import { isRecord } from '../shared/object-guards.js';

export type SessionTitleSource = 'default' | 'first_input' | 'generated' | 'manual';

export interface SessionTitleState {
  source?: SessionTitleSource;
  attempted: boolean;
}

export interface SessionTitlePatch {
  source?: SessionTitleSource;
  attempted?: boolean;
}

export interface SessionTitleStore {
  read: (sessionId: string) => Promise<SessionTitleState>;
  claim: (
    sessionId: string,
    expectedSources: readonly (SessionTitleSource | undefined)[],
    patch: SessionTitlePatch,
  ) => Promise<boolean>;
  set: (sessionId: string, patch: SessionTitlePatch) => Promise<void>;
}

interface MetadataStore {
  get: (sessionId: string) => Promise<SessionMetadata>;
  setSessionMetadata: (sessionId: string, patch: SessionMetadata) => Promise<SessionMetadata>;
  updateSessionMetadata: (
    sessionId: string,
    decide: (current: SessionMetadata | undefined) => SessionMetadata | null,
  ) => Promise<{ metadata: SessionMetadata; changed: boolean }>;
}

const isTitleSource = (value: unknown): value is SessionTitleSource => (
  value === 'default'
  || value === 'first_input'
  || value === 'generated'
  || value === 'manual'
);

const stateOf = (metadata: SessionMetadata | undefined): SessionTitleState => {
  if (!isRecord(metadata)) return { attempted: false };
  const pialo = metadata.pialo;
  if (!isRecord(pialo)) return { attempted: false };
  const title = pialo.sessionTitle;
  if (!isRecord(title)) return { attempted: false };
  const state: SessionTitleState = { attempted: title.attempted === true };
  if (isTitleSource(title.source)) state.source = title.source;
  return state;
};

const patchOf = (patch: SessionTitlePatch): SessionMetadata => ({
  pialo: { sessionTitle: { ...patch } },
});

export const createSessionTitleStore = (metadata: MetadataStore): SessionTitleStore => ({
  read: async (sessionId) => stateOf(await metadata.get(sessionId)),
  claim: async (sessionId, expectedSources, patch) => {
    const result = await metadata.updateSessionMetadata(sessionId, (current) => {
      const state = stateOf(current);
      return expectedSources.includes(state.source) ? patchOf(patch) : null;
    });
    return result.changed;
  },
  set: async (sessionId, patch) => {
    await metadata.setSessionMetadata(sessionId, patchOf(patch));
  },
});
