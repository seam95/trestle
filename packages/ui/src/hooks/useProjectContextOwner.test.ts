import { describe, expect, test } from 'bun:test';

import { CHAT_DRAFT_PROJECT_ID } from '@/lib/chatDirectories';
import { resolveProjectContextOwner } from './useProjectContextOwner';

const projects = [
  { id: 'pialo', path: '/workspace/pialo', label: 'Pialo' },
];

describe('resolveProjectContextOwner', () => {
  test('resolves a managed chat directory to the Chats root instead of the active project', () => {
    const owner = resolveProjectContextOwner({
      projects,
      worktreesByProject: new Map(),
      directory: '/Users/test/.config/pialo/chats/2026-08-27/session-a',
      activeProjectId: 'pialo',
      chatDraftOpen: false,
      chatDraftTarget: 'project',
      chatsRoot: '/Users/test/.config/pialo/chats',
    });

    expect(owner).toEqual({
      id: CHAT_DRAFT_PROJECT_ID,
      path: '/Users/test/.config/pialo/chats',
    });
  });

  test('resolves a worktree session to its owning project', () => {
    const owner = resolveProjectContextOwner({
      projects,
      worktreesByProject: new Map([
        ['/workspace/pialo', [{
          path: '/workspace/pialo-feature',
          projectDirectory: '/workspace/pialo',
          branch: 'feature',
          label: 'feature',
        }]],
      ]),
      directory: '/workspace/pialo-feature',
      activeProjectId: null,
      chatDraftOpen: false,
      chatDraftTarget: 'project',
      chatsRoot: '/Users/test/.config/pialo/chats',
    });

    expect(owner).toEqual({ id: 'pialo', path: '/workspace/pialo' });
  });

  test('returns null for a recognized directory that owns nothing, instead of borrowing the active project', () => {
    const owner = resolveProjectContextOwner({
      projects,
      worktreesByProject: new Map(),
      directory: '/some/other/project',
      activeProjectId: 'pialo',
      chatDraftOpen: false,
      chatDraftTarget: 'project',
      chatsRoot: '/Users/test/.config/pialo/chats',
    });

    expect(owner).toBeNull();
  });

  test('falls back to the active project only when there is no directory at all', () => {
    const owner = resolveProjectContextOwner({
      projects,
      worktreesByProject: new Map(),
      directory: null,
      activeProjectId: 'pialo',
      chatDraftOpen: false,
      chatDraftTarget: 'project',
      chatsRoot: '/Users/test/.config/pialo/chats',
    });

    expect(owner).toEqual({ id: 'pialo', path: '/workspace/pialo' });
  });

  test('never falls back to the first project when the active project is unknown', () => {
    const owner = resolveProjectContextOwner({
      projects,
      worktreesByProject: new Map(),
      directory: null,
      activeProjectId: 'missing-project',
      chatDraftOpen: false,
      chatDraftTarget: 'project',
      chatsRoot: '/Users/test/.config/pialo/chats',
    });

    expect(owner).toBeNull();
  });
});

describe('resolvePlanRequestOwner', () => {
  test('takes the asking session directory owner, else the registered project with that storage id', async () => {
    const { useProjectsStore } = await import('@/stores/useProjectsStore');
    const { resolveProjectContextId } = await import('@/lib/projectContextApi');
    const { resolvePlanRequestOwner } = await import('./useProjectContextOwner');
    const other = { id: 'other', path: '/workspace/other', label: 'Other' };
    useProjectsStore.setState({ projects: [...projects, other] });
    const pialoId = resolveProjectContextId(projects[0]);

    expect(resolvePlanRequestOwner('/workspace/pialo/packages/ui', pialoId))
      .toEqual({ id: 'pialo', path: '/workspace/pialo' });
    // The agent named another project than the one its session works in.
    expect(resolvePlanRequestOwner('/workspace/pialo', resolveProjectContextId(other)))
      .toEqual({ id: 'other', path: '/workspace/other' });
    expect(resolvePlanRequestOwner('/workspace/pialo', 'path_unknown')).toBeNull();
  });
});
