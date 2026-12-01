import React from 'react';
import { resolveHeaderWorkspaceInfo, type HeaderWorkspaceInfo } from '@/components/layout/headerWorkspace';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { runBackgroundNetworkTask } from '@/lib/background-network';
import { isChatDirectoryForHome } from '@/lib/chatDirectories';
import { normalizePath } from '@/lib/pathNormalization';
import { useDirectoryStore } from '@/stores/useDirectoryStore';
import { useGitBranchLabel, useGitStore, useIsGitRepo } from '@/stores/useGitStore';
import { resolveGlobalSessionDirectory, useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useSessionWorktreeStore } from '@/sync/session-worktree-store';

export type HeaderWorkspaceState = {
  workspaceInfo: HeaderWorkspaceInfo | null;
  contextDirectory: string | null;
};

export const useHeaderWorkspace = (): HeaderWorkspaceState => {
  const { git } = useRuntimeAPIs();
  const ensureStatus = useGitStore((state) => state.ensureStatus);

  const effectiveDirectory = useEffectiveDirectory();
  const currentSessionId = useSessionUIStore((state) => state.currentSessionId);
  const isNewSessionDraftOpen = useSessionUIStore((state) => Boolean(state.newSessionDraft?.open));
  const draftTarget = useSessionUIStore((state) => state.newSessionDraft.target);
  const draftDirectory = useSessionUIStore((state) => {
    if (!state.newSessionDraft?.open) return '';
    return normalizePath(state.newSessionDraft.bootstrapPendingDirectory ?? state.newSessionDraft.directoryOverride ?? null) ?? '';
  });
  const draftWorktreeRoot = useSessionUIStore((state) => {
    if (!state.newSessionDraft?.open) return null;
    return state.newSessionDraft.bootstrapPendingDirectory ?? state.newSessionDraft.worktreeStartDirectory?.worktreeRoot ?? null;
  });
  const draftProjectId = useSessionUIStore((state) => (
    state.newSessionDraft?.open ? state.newSessionDraft.selectedProjectId ?? null : null
  ));
  const selectedSessionDirectory = useSessionUIStore((state) => state.currentSessionDirectory);
  const availableWorktreesByProject = useSessionUIStore((state) => state.availableWorktreesByProject);
  const sessionWorktreeMetadata = useSessionUIStore((state) => (
    currentSessionId ? state.worktreeMetadata.get(currentSessionId) ?? null : null
  ));
  const worktreeAttachment = useSessionWorktreeStore((state) => (
    currentSessionId ? state.getAttachment(currentSessionId) ?? null : null
  ));
  const globalSessionDirectory = useGlobalSessionsStore((state) => {
    if (!currentSessionId) return null;
    const record = state.entityById.get(currentSessionId);
    return record ? resolveGlobalSessionDirectory(record) : null;
  });

  const projects = useProjectsStore((state) => state.projects);
  const homeDirectory = useDirectoryStore((state) => state.homeDirectory);

  const worktreeDirectory = normalizePath(sessionWorktreeMetadata?.path ?? null) ?? '';
  const sessionDirectory = normalizePath(globalSessionDirectory ?? selectedSessionDirectory ?? null) ?? '';
  const checkoutDirectory = isNewSessionDraftOpen
    ? draftDirectory
    : (worktreeDirectory || sessionDirectory);

  const isChatContext = isNewSessionDraftOpen
    ? draftTarget === 'chat'
    : isChatDirectoryForHome(sessionDirectory, homeDirectory);

  const gitBranch = useGitBranchLabel(checkoutDirectory || null);
  const isGitRepo = useIsGitRepo(checkoutDirectory || null);

  React.useEffect(() => {
    if (isChatContext || !checkoutDirectory || !git) return;
    void runBackgroundNetworkTask(() => ensureStatus(checkoutDirectory, git));
  }, [checkoutDirectory, ensureStatus, git, isChatContext]);

  const [linkedCheckout, setLinkedCheckout] = React.useState<{ directory: string; value: boolean | null } | null>(null);
  React.useEffect(() => {
    if (!git || isChatContext || isNewSessionDraftOpen || !checkoutDirectory) {
      setLinkedCheckout(null);
      return undefined;
    }
    let cancelled = false;
    void git.isLinkedWorktree(checkoutDirectory).then(
      (value) => {
        if (!cancelled) setLinkedCheckout({ directory: checkoutDirectory, value });
      },
      () => {
        if (!cancelled) setLinkedCheckout({ directory: checkoutDirectory, value: null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [checkoutDirectory, git, isChatContext, isNewSessionDraftOpen]);

  const checkoutIsLinkedWorktree = linkedCheckout?.directory === checkoutDirectory
    ? linkedCheckout.value
    : null;

  const workspaceInfo = React.useMemo(() => resolveHeaderWorkspaceInfo({
    openDirectory: checkoutDirectory,
    isChatContext,
    projects,
    availableWorktreesByProject,
    sessionWorktreeMetadata,
    worktreeAttachment,
    draftWorktreeRoot,
    draftProjectId,
    gitBranch,
    isGitRepo,
    checkoutIsLinkedWorktree,
  }), [
    availableWorktreesByProject,
    checkoutDirectory,
    checkoutIsLinkedWorktree,
    draftProjectId,
    draftWorktreeRoot,
    gitBranch,
    isChatContext,
    isGitRepo,
    projects,
    sessionWorktreeMetadata,
    worktreeAttachment,
  ]);

  return {
    workspaceInfo,
    contextDirectory: effectiveDirectory ?? workspaceInfo?.directory ?? null,
  };
};
