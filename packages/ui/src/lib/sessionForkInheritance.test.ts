import { describe, expect, test } from 'bun:test';
import type { Metadata, Session } from '@/lib/pi/model';
import { applyForkInheritance, withoutSourceOwnedLinks, type ForkInheritanceDeps } from './sessionForkInheritance';

const forkWith = (metadata: Metadata): Session => ({
  id: 'ses_fork',
  projectID: 'proj_1',
  directory: '/repo',
  title: 'Forked',
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
  metadata,
});

const harness = (fork: Session, overrides: Partial<ForkInheritanceDeps> = {}) => {
  const patches: Metadata[] = [];
  const permissions: Array<[string, Session['permissions']]> = [];
  const deps: ForkInheritanceDeps = {
    patchMetadata: async (_sessionId, updater) => {
      patches.push(updater(fork.metadata ?? {}));
    },
    setPermissions: async (sessionId, rules) => {
      permissions.push([sessionId, rules]);
    },
    ...overrides,
  };
  return { deps, patches, permissions };
};

describe('a fork of an agent\'s worker session', () => {
  test('is the user\'s own session: no link to the agent and the question tool back', async () => {
    const fork = { ...forkWith({ pialo: { kind: 'operator-child', parentID: 'ses_operator' } }), permissions: [{ action: 'question', resource: '*', effect: 'deny' as const }] };
    const { deps, patches, permissions } = harness(fork);
    await applyForkInheritance('ses_worker', fork, deps);
    expect(permissions).toEqual([['ses_fork', []]]);
    expect(patches).toEqual([{}]);
  });
});

describe('withoutSourceOwnedLinks', () => {
  test('drops the btw marker when the source is a btw thread', () => {
    const metadata: Metadata = {
      pialo: { kind: 'btw', originalSessionID: 'ses_parent', btwBoundaryMessageID: 'msg_1' },
    };
    expect(withoutSourceOwnedLinks(metadata)).toEqual({});
  });

  test('drops the scheduled-run marker, so the fork can go into In work', () => {
    expect(withoutSourceOwnedLinks({ other: 1, pialo: { kind: 'scheduled' } })).toEqual({ other: 1 });
  });

  test('keeps a review marker and returns the same object when nothing changes', () => {
    const metadata: Metadata = { pialo: { kind: 'review', originalSessionID: 'ses_parent' } };
    expect(withoutSourceOwnedLinks(metadata)).toBe(metadata);
  });
});
