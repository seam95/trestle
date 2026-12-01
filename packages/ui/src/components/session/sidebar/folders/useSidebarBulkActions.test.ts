import { describe, expect, test } from 'bun:test';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { createDeletionFlow } from '../sessions/sessionSubtreeActions';
import type { Session } from '@/lib/pi/model';
import { resolveBulkDeleteConfirmation, resolveSelectionFolderScopes, resolveSelectionFolderIds } from './useSidebarBulkActions';

const linked = (id: string, parentID: string | null): Session => (
  // SAFETY: the root selection reads only id and parentID.
  { id, projectID: 'project', title: id, directory: '/workspace', cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, time: { created: 1, updated: 1 }, parentID } as Session
);

describe('sidebar bulk project scopes', () => {
  test('uses every root and worktree scope owned by the selected project', () => {
    const scopes = resolveSelectionFolderScopes('project-a', (projectId) => projectId === 'project-a'
      ? [
        { scopeKey: '/workspace/project-a', directory: '/workspace/project-a' },
        { scopeKey: '/workspace/project-a-worktree', directory: '/workspace/project-a-worktree' },
      ]
      : []);

    expect(scopes).toEqual(['/workspace/project-a', '/workspace/project-a-worktree']);
  });

  test('keeps a directory scope when no project scope owns it', () => {
    expect(resolveSelectionFolderScopes('/workspace/vscode', () => [])).toEqual(['/workspace/vscode']);
  });

  test('limits folder actions to matching owners and waits for unresolved ownership', () => {
    const owners = new Map([
      ['project-session', 'project-a'],
      ['other-project-session', 'project-b'],
      ['managed-chat', '/home/.config/pialo/chats'],
    ]);

    expect(resolveSelectionFolderIds(['project-session'], 'project-a', owners)).toEqual(['project-session']);
    expect(resolveSelectionFolderIds(['project-session', 'other-project-session'], 'project-a', owners)).toEqual(['project-session']);
    expect(resolveSelectionFolderIds(['other-project-session'], 'project-a', owners)).toEqual([]);
    expect(resolveSelectionFolderIds(['project-session', 'unresolved'], 'project-a', owners)).toEqual([]);
    expect(resolveSelectionFolderIds(['project-session'], null, owners)).toEqual([]);
    expect(resolveSelectionFolderIds(['managed-chat'], '/home/.config/pialo/chats', owners)).toEqual(['managed-chat']);
  });
});

describe('bulk delete confirmation authority', () => {
  test('executes only the unchanged immutable target snapshot', () => {
    const value = { sessionIds: ['a', 'b'], sessionCount: 2, archivedBucket: true, rootCount: 2 };
    const sessions = new Map([
      ['a', { time: { archived: 1 } }],
      ['b', { time: { archived: 2 } }],
    ]);

    expect(resolveBulkDeleteConfirmation(value, sessions)).toEqual({ ready: true, value });
  });

  test('requires confirmation again when targets change, keeping a requested delete a delete', () => {
    const value = { sessionIds: ['a', 'b'], sessionCount: 2, archivedBucket: true };
    const sessions = new Map([['a', { time: { archived: 0 } }]]);

    expect(resolveBulkDeleteConfirmation(value, sessions)).toEqual({
      ready: false,
      value: { sessionIds: ['a'], sessionCount: 1, archivedBucket: true, rootCount: 1 },
    });
  });

  test('keeps the host preview only while every target is still selected', () => {
    const flow = createDeletionFlow({
      preview: async () => { throw new Error('not read here'); },
      confirm: async () => ({ kind: 'failed', error: new Error('not confirmed here') }),
    });
    const value = { sessionIds: ['a', 'b'], sessionCount: 2, archivedBucket: true, rootCount: 2, flow };
    const both = new Map([['a', { time: { archived: 0 } }], ['b', { time: { archived: 0 } }]]);

    expect(resolveBulkDeleteConfirmation(value, both)).toEqual({ ready: true, value });
    expect(resolveBulkDeleteConfirmation(value, new Map([['a', { time: { archived: 0 } }]]))).toEqual({
      ready: false,
      value: { sessionIds: ['a'], sessionCount: 1, archivedBucket: true, rootCount: 1 },
    });
  });

  test('counts a selected parent and its subsessions as one deletion', () => {
    useGlobalSessionsStore.getState().upsertSessions([linked('root', null), linked('child', 'root'), linked('other', null)]);
    const sessions = new Map([['root', { time: { archived: 0 } }], ['child', { time: { archived: 0 } }], ['other', { time: { archived: 0 } }]]);
    const value = { sessionIds: ['root', 'child', 'other'], sessionCount: 3, archivedBucket: true, rootCount: 2 };

    expect(resolveBulkDeleteConfirmation(value, sessions)).toEqual({ ready: true, value });
    expect(resolveBulkDeleteConfirmation({ sessionIds: ['root', 'child', 'other'], sessionCount: 3, archivedBucket: true }, sessions))
      .toMatchObject({ ready: true, value: { sessionIds: ['root', 'child', 'other'], rootCount: 2 } });
  });

  test('preserves a chosen detach policy for bulk archive', () => {
    const value = { sessionIds: ['a'], sessionCount: 1, archivedBucket: false, subsessionPolicy: 'detach' as const };
    const sessions = new Map([['a', { time: { archived: 0 } }]]);

    expect(resolveBulkDeleteConfirmation(value, sessions)).toEqual({ ready: true, value });
  });

  test('turns a requested archive into a delete once every target is already archived', () => {
    const value = { sessionIds: ['a', 'b'], sessionCount: 2, archivedBucket: false };
    const sessions = new Map([['a', { time: { archived: 1 } }], ['b', { time: { archived: 2 } }]]);

    expect(resolveBulkDeleteConfirmation(value, sessions)).toEqual({
      ready: false,
      value: { sessionIds: ['a', 'b'], sessionCount: 2, archivedBucket: true, rootCount: 2 },
    });
  });
});
