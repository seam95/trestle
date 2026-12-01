import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, test } from 'vitest';

import {
  PROPOSAL_TTL_MS,
  PROPOSALS_MAX,
  createSubsessionProposalStore,
} from './subsession-proposals.js';
import { validateStartSessionArgs } from './subsessions-tools.js';

const dirs: string[] = [];

const dataDir = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-proposals-'));
  dirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const draft = (title: string) => ({
  title,
  prompt: `Do ${title}`,
  background: 'Context '.repeat(20),
});

describe('subsession proposals', () => {
  test('enforces max 3 proposals per turn, 20-item FIFO eviction, and 7-day TTL', async () => {
    let now = 1_000_000;
    const store = createSubsessionProposalStore({ dataDir: dataDir(), now: () => now });
    for (let index = 0; index < 3; index += 1) {
      await store.add({ parentSessionId: 'parent', turnId: 'turn-1', draft: draft(`Same turn ${index}`) });
    }
    await expect(store.add({
      parentSessionId: 'parent',
      turnId: 'turn-1',
      draft: draft('Fourth in turn'),
    })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });

    const ids: string[] = [];
    for (let index = 0; index < PROPOSALS_MAX + 1; index += 1) {
      const proposal = await store.add({
        parentSessionId: 'parent',
        turnId: `turn-${index + 2}`,
        draft: draft(`Proposal ${index}`),
      });
      ids.push(proposal.proposalId);
    }
    const pending = (await store.list('parent')).filter((proposal) => proposal.status === 'pending');
    expect(pending).toHaveLength(PROPOSALS_MAX);
    expect(pending.map((proposal) => proposal.proposalId)).not.toContain(ids[0]);

    now += PROPOSAL_TTL_MS + 1;
    const expired = await store.list('parent');
    expect(expired.every((proposal) => proposal.status === 'expired')).toBe(true);
    const fresh = await store.add({ parentSessionId: 'parent', turnId: 'turn-later', draft: draft('Later') });
    expect((await store.list('parent')).map((proposal) => proposal.proposalId)).toEqual([fresh.proposalId]);
  });

  test('claims a proposal once and refuses to dismiss it after starting', async () => {
    const store = createSubsessionProposalStore({ dataDir: dataDir(), now: () => 5_000 });
    const proposal = await store.add({ parentSessionId: 'parent', turnId: 'turn-1', draft: draft('Follow up') });
    const first = await store.claimForStart({ parentSessionId: 'parent', proposalId: proposal.proposalId });
    expect(first.claimed).toBe(true);
    expect(first.proposal.status).toBe('started');
    const second = await store.claimForStart({ parentSessionId: 'parent', proposalId: proposal.proposalId });
    expect(second.claimed).toBe(false);
    await expect(store.dismiss({ parentSessionId: 'parent', proposalId: proposal.proposalId }))
      .rejects.toMatchObject({ code: 'SESSION_CONFLICT' });
    const started = await store.markStarted({ parentSessionId: 'parent', proposalId: proposal.proposalId, sessionId: 'child' });
    expect(started.startedSessionId).toBe('child');
  });

  test('rejects extra overrides when starting by proposal_id', () => {
    const proposalId = 'task_0123456789ab';
    expect(validateStartSessionArgs({ proposal_id: proposalId }).ok).toBe(true);
    expect(validateStartSessionArgs({ proposal_id: proposalId, prompt: 'Do it', background: 'b'.repeat(100) }).ok).toBe(true);
    expect(validateStartSessionArgs({ proposal_id: proposalId, prompt: 'Do it', background: 'b'.repeat(100), title: 'Extra' }).ok).toBe(false);
    expect(validateStartSessionArgs({ proposal_id: proposalId, prompt: 'Do it', background: 'b'.repeat(100), context: 'fork' }).ok).toBe(false);
    expect(validateStartSessionArgs({ proposal_id: proposalId, prompt: 'Do it', background: 'short' }).ok).toBe(false);
    expect(validateStartSessionArgs({ proposal_id: proposalId, wake_when_done: true }).ok).toBe(true);
  });

  test('releases a failed start so the proposal can be started or dismissed again', async () => {
    const store = createSubsessionProposalStore({ dataDir: dataDir(), now: () => 6_000 });
    const proposal = await store.add({ parentSessionId: 'parent', turnId: 'turn-1', draft: draft('Retry') });
    await store.claimForStart({ parentSessionId: 'parent', proposalId: proposal.proposalId });
    const released = await store.releaseStart({ parentSessionId: 'parent', proposalId: proposal.proposalId });
    expect(released.status).toBe('pending');
    const again = await store.claimForStart({ parentSessionId: 'parent', proposalId: proposal.proposalId });
    expect(again.claimed).toBe(true);
  });
});
