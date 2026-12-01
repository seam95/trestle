import React from 'react';
import type { AgentDefinition, AgentDefinitionsSnapshot, CatalogChangedPush, RemoveAgentDefinitionInput, SaveAgentDefinitionInput } from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';
import * as hostApi from '@/lib/pi/host-api';
import { normalizePath } from '@/lib/pathNormalization';
import { captureRuntimeInstance, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';

export type AgentDefinitionSaveOutcome =
  | { kind: 'saved'; definition: AgentDefinition }
  | { kind: 'conflict'; message: string; snapshot: AgentDefinitionsSnapshot | null }
  | { kind: 'failed'; message: string };

export type AgentDefinitionRemoveOutcome = { kind: 'removed' } | { kind: 'failed'; message: string };

export interface AgentDefinitionsController {
  snapshot: AgentDefinitionsSnapshot | null;
  loading: boolean;
  saving: boolean;
  error: string | null;
  refresh: () => Promise<AgentDefinitionsSnapshot | null>;
  save: (input: SaveAgentDefinitionInput) => Promise<AgentDefinitionSaveOutcome>;
  remove: (input: RemoveAgentDefinitionInput) => Promise<AgentDefinitionRemoveOutcome>;
}

interface Listed {
  directory: string | null;
  snapshot: AgentDefinitionsSnapshot;
}

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

export function useAgentDefinitions(directory: string | null): AgentDefinitionsController {
  const [listed, setListed] = React.useState<Listed | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const requestSeq = React.useRef(0);
  const saveInFlight = React.useRef(false);
  const reloadAfterSave = React.useRef(false);

  const refresh = React.useCallback(async (): Promise<AgentDefinitionsSnapshot | null> => {
    const seq = ++requestSeq.current;
    const isCurrent = captureRuntimeInstance();
    setLoading(true);
    try {
      const snapshot = await hostApi.listAgentDefinitions(piClient, directory);
      if (seq !== requestSeq.current || !isCurrent()) return null;
      setListed({ directory, snapshot });
      setError(null);
      return snapshot;
    } catch (cause) {
      if (seq !== requestSeq.current || !isCurrent()) return null;
      setError(messageOf(cause));
      return null;
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [directory]);

  const latestRefresh = React.useRef(refresh);
  React.useEffect(() => {
    latestRefresh.current = refresh;
    void refresh();
  }, [refresh]);

  React.useEffect(() => subscribeRuntimeEndpointChanged(() => {
    requestSeq.current += 1;
    setListed(null);
    void latestRefresh.current();
  }), []);

  React.useEffect(() => piClient.subscribePushes((push) => {
    if (push.channel !== 'catalog.changed') return;
    // SAFETY: the Pi client validates catalog.changed before dispatching its payload.
    const { scope, directory: changedDirectory } = push.data as CatalogChangedPush;
    if (scope !== 'global' && (!changedDirectory || !directory || normalizePath(changedDirectory) !== normalizePath(directory))) return;
    if (saveInFlight.current) reloadAfterSave.current = true;
    else void refresh();
  }), [directory, refresh]);

  React.useEffect(() => piClient.subscribeStatus((status) => {
    if (status === 'open') void refresh();
  }), [refresh]);

  const save = React.useCallback(async (input: SaveAgentDefinitionInput): Promise<AgentDefinitionSaveOutcome> => {
    const isCurrent = captureRuntimeInstance();
    setSaving(true);
    saveInFlight.current = true;
    try {
      const answer = await hostApi.saveAgentDefinition(piClient, input);
      if (!answer.ok) {
        const snapshot = await refresh();
        return { kind: 'conflict', message: answer.message, snapshot };
      }
      if (isCurrent() && (input.directory ?? null) === directory) setListed({ directory, snapshot: answer.snapshot });
      return { kind: 'saved', definition: answer.definition };
    } catch (cause) {
      return { kind: 'failed', message: messageOf(cause) };
    } finally {
      saveInFlight.current = false;
      setSaving(false);
      if (reloadAfterSave.current) {
        reloadAfterSave.current = false;
        void refresh();
      }
    }
  }, [directory, refresh]);

  return {
    snapshot: listed !== null && listed.directory === directory ? listed.snapshot : null,
    loading,
    saving,
    error,
    refresh,
    save,
    remove: React.useCallback(async (input: RemoveAgentDefinitionInput): Promise<AgentDefinitionRemoveOutcome> => {
      const isCurrent = captureRuntimeInstance();
      try {
        const answer = await hostApi.removeAgentDefinition(piClient, input);
        if (!answer.ok) {
          await refresh();
          return { kind: 'failed', message: answer.message };
        }
        if (isCurrent() && (input.directory ?? null) === directory) setListed({ directory, snapshot: answer.snapshot });
        return { kind: 'removed' };
      } catch (cause) {
        return { kind: 'failed', message: messageOf(cause) };
      }
    }, [directory, refresh]),
  };
}
