import { create } from "zustand";
import { persist } from "zustand/middleware";
import { z } from "zod";
import type { Session } from "@/lib/pi/model";
import {
    resolvePermissionMode,
    type PermissionMode,
    type PermissionModeMap,
    type PermissionPolicySnapshot,
} from "./utils/permissionAutoAccept";
import { getAllSyncSessionMap } from "@/sync/sync-refs";
import { createDeferredSafeJSONStorage } from "./utils/safeStorage";
import { useSessionUIStore } from "@/sync/session-ui-store";
import { getRuntimeKey } from "@/lib/runtime-switch";

interface PermissionStore {
    modes: PermissionModeMap;
    spaceModes: Readonly<Record<string, PermissionModeMap>>;
    loaded: boolean;
    saving: boolean;
    lastAppliedRevision: number;
    legacyCandidate: Record<string, boolean> | null;
    legacyRuntimeKey: string | null;
    hydrate: () => Promise<void>;
    applySnapshot: (snapshot: PermissionPolicySnapshot, expectedRuntimeKey?: string, owner?: string) => void;
    refreshSpaceModes: (spaceId: string) => Promise<boolean>;
    reset: () => void;
    getSessionMode: (sessionId: string) => PermissionMode;
    setSessionMode: (sessionId: string, mode: PermissionMode) => Promise<void>;
}

const modeOwnerOf = (_directory: string | null | undefined): string => "";

const sessionDirectoryOf = (sessionId: string, sessionById: ReadonlyMap<string, Session>): string | null => (
    sessionById.get(sessionId)?.directory ?? useSessionUIStore.getState().getDirectoryForSession(sessionId)
);

const spaceRevisions = new Map<string, number>();
const spaceRevisionKey = (runtimeKey: string, spaceId: string) => `${runtimeKey}\n${spaceId}`;

const modeOf = (modes: PermissionModeMap, sessionById: ReadonlyMap<string, Session>, sessionId: string) =>
    resolvePermissionMode({ modes, sessions: [], sessionById, sessionID: sessionId });

const legacySessionsSchema = z.record(z.string().min(1), z.boolean());

const persistedV1Schema = z.object({
    autoAccept: legacySessionsSchema.catch({}).default({}),
}).catch({ autoAccept: {} });

const persistedV2Schema = z.object({
    legacyCandidate: legacySessionsSchema.nullable().catch(null).default(null),
    legacyRuntimeKey: z.string().nullable().catch(null).default(null),
}).catch({ legacyCandidate: null, legacyRuntimeKey: null });

export const usePermissionStore = create<PermissionStore>()(persist((set, get) => ({
    modes: {},
    spaceModes: {},
    loaded: false,
    saving: false,
    lastAppliedRevision: -1,
    legacyCandidate: null,
    legacyRuntimeKey: null,

    hydrate: async () => {
        const legacyCandidate = get().legacyCandidate;
        if (!legacyCandidate || Object.keys(legacyCandidate).length === 0) {
            set({ loaded: true, legacyCandidate: null, legacyRuntimeKey: null });
            return;
        }
        const modes: PermissionModeMap = { ...get().modes };
        for (const [sessionId, enabled] of Object.entries(legacyCandidate)) {
            if (sessionId) modes[sessionId] = enabled ? "auto" : "ask";
        }
        set({ modes, loaded: true, legacyCandidate: null, legacyRuntimeKey: null });
    },

    reset: () => {
        spaceRevisions.clear();
        set({ modes: {}, spaceModes: {}, loaded: false, saving: false, lastAppliedRevision: -1 });
    },

    applySnapshot: (snapshot, expectedRuntimeKey, owner = "") => {
        if (expectedRuntimeKey && expectedRuntimeKey !== getRuntimeKey()) return;
        const { revision } = snapshot;
        if (owner) {
            const key = spaceRevisionKey(expectedRuntimeKey ?? getRuntimeKey(), owner);
            if (revision !== undefined) {
                if (revision < (spaceRevisions.get(key) ?? -1)) return;
                spaceRevisions.set(key, revision);
            }
            set((state) => ({ spaceModes: { ...state.spaceModes, [owner]: snapshot.modes } }));
            return;
        }
        set((state) => {
            if (revision === undefined) {
                return state.lastAppliedRevision >= 0 ? state : { modes: snapshot.modes, loaded: true };
            }
            if (revision < state.lastAppliedRevision) return state;
            return { modes: snapshot.modes, loaded: true, lastAppliedRevision: revision };
        });
    },

    refreshSpaceModes: async () => false,

    getSessionMode: (sessionId) => {
        if (!sessionId) return "ask";
        const sessionById = getAllSyncSessionMap();
        const owner = modeOwnerOf(sessionDirectoryOf(sessionId, sessionById));
        const modes = owner ? get().spaceModes[owner] ?? {} : get().modes;
        if (Object.keys(modes).length === 0) return "ask";
        return modeOf(modes, sessionById, sessionId);
    },

    setSessionMode: async (sessionId, mode) => {
        if (!sessionId) return;
        set((state) => ({ modes: { ...state.modes, [sessionId]: mode }, loaded: true }));
    },

}), {
    name: "permission-store",
    storage: createDeferredSafeJSONStorage(),
    version: 2,
    migrate: (persisted, version) => {
        if (version < 2) {
            const legacyCandidate = persistedV1Schema.parse(persisted ?? {}).autoAccept;
            return {
                legacyCandidate: Object.keys(legacyCandidate).length > 0 ? legacyCandidate : null,
                legacyRuntimeKey: null,
            };
        }
        return persistedV2Schema.parse(persisted ?? {});
    },
    partialize: (state) => ({
        legacyCandidate: state.legacyCandidate,
        legacyRuntimeKey: state.legacyRuntimeKey,
    }),
}));
