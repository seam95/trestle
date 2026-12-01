import React from 'react';
import type { Session } from '@/lib/pi/model';
import { subscribePialoEvents } from '@/lib/pialoEvents';
import { refreshGlobalSessions, refreshGlobalSessionsForDirectories, useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useChildStoreManager } from '@/sync/sync-context';
import { getAllSyncSessions } from '@/sync/sync-refs';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useDirectoryStore } from '@/stores/useDirectoryStore';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { buildSessionBootstrapDemands } from './sessionBootstrapDemands';
import { buildKnownSessionDirectories } from './sessionListDirectories';
import { useAuthoritativeSessionCleanup } from './useAuthoritativeSessionCleanup';

const EMPTY_SESSIONS: Session[] = [];

export const useSessionListSync = () => {
  const childStores = useChildStoreManager();
  const projects = useProjectsStore((state) => state.projects);
  const currentDirectory = useDirectoryStore((state) => state.currentDirectory);
  const currentSessionDirectory = useSessionUIStore((state) => state.currentSessionDirectory);
  const availableWorktreesByProject = useSessionUIStore((state) => state.availableWorktreesByProject);
  const knownDirectories = React.useMemo(
    () => buildKnownSessionDirectories(projects, availableWorktreesByProject),
    [availableWorktreesByProject, projects],
  );
  const authoritativeSessions = useGlobalSessionsStore((state) => state.authoritativeSessions);
  const bootstrapDemandOwner = `session-list-sync:${React.useId()}`;

  React.useEffect(() => {
    childStores.setBootstrapDemand(bootstrapDemandOwner, buildSessionBootstrapDemands({
      currentDirectory,
      currentSessionDirectory,
    }));
    return () => childStores.clearBootstrapDemand(bootstrapDemandOwner);
  }, [bootstrapDemandOwner, childStores, currentDirectory, currentSessionDirectory]);

  const knownProjectSessionDirectoriesRef = React.useRef<Set<string> | null>(null);
  React.useEffect(() => {
    const directories = new Set(knownDirectories);
    const previous = knownProjectSessionDirectoriesRef.current;
    knownProjectSessionDirectoriesRef.current = directories;
    const added = previous ? [...directories].filter((directory) => !previous.has(directory)) : [];
    if (added.length) void refreshGlobalSessionsForDirectories(added, getAllSyncSessions());
  }, [knownDirectories]);

  React.useEffect(() => {
    let timeout: ReturnType<typeof setTimeout> | null = null;
    let refreshAll = false;
    const directories = new Set<string>();
    const unsubscribe = subscribePialoEvents((event) => {
      if (event.type === 'scheduled-task-ran') refreshAll = true;
      else if (event.type === 'session-created') directories.add(event.directory);
      else return;
      if (timeout) clearTimeout(timeout);
      timeout = setTimeout(() => {
        timeout = null;
        if (refreshAll) {
          refreshAll = false;
          directories.clear();
          void refreshGlobalSessions(getAllSyncSessions());
          return;
        }
        const requested = [...directories];
        directories.clear();
        if (requested.length) void refreshGlobalSessionsForDirectories(requested, getAllSyncSessions());
      }, 500);
    });
    return () => {
      if (timeout) clearTimeout(timeout);
      unsubscribe();
    };
  }, []);

  useAuthoritativeSessionCleanup({
    enabled: true,
    hasAuthoritativeGlobalSessions: authoritativeSessions != null,
    sessions: authoritativeSessions ?? EMPTY_SESSIONS,
  });
};
