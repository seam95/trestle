import { describe, expect, test } from 'bun:test';
import type { Session } from '@/lib/pi/model';

import { mergeSessionRecord } from './globalSessionStructure';

type SessionWithProjectMetadata = Session & {
  project?: { id?: string; worktree?: string } | null;
};

const sessionWithProjectMetadata = (
  projectID: string,
  project: SessionWithProjectMetadata['project'],
): SessionWithProjectMetadata => ({
  id: 'session',
  projectID,
  directory: '/workspace',
  title: 'Session',
  cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
  project,
});

describe('mergeSessionRecord', () => {
  test('retains project identity when a lighter record omits it', () => {
    const existing = sessionWithProjectMetadata('project', { id: 'project', worktree: '/workspace' });
    const incoming = sessionWithProjectMetadata('project', { worktree: '/workspace' });

    expect(mergeSessionRecord(incoming, existing)).toEqual({
      ...incoming,
      project: { id: 'project', worktree: '/workspace' },
    });
  });

  test('does not pair an incoming project worktree with a conflicting previous ID', () => {
    const existing = sessionWithProjectMetadata('old-project', { id: 'old-project', worktree: '/workspace/old' });
    const incoming = sessionWithProjectMetadata('new-project', { id: 'new-project', worktree: '/workspace/new' });

    expect(mergeSessionRecord(incoming, existing)).toEqual({
      ...incoming,
    });
  });
});
