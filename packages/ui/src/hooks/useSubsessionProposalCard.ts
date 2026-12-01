import React from 'react';
import { z } from 'zod';

import type { SubsessionProposal } from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';

const proposalSchema = z.object({
  proposalId: z.string(),
  parentSessionId: z.string(),
  title: z.string(),
  prompt: z.string(),
  background: z.string().optional(),
  context: z.enum(['fresh', 'fork']).optional(),
  status: z.enum(['pending', 'started', 'dismissed', 'expired']),
  createdAt: z.number(),
  expiresAt: z.number(),
  startedSessionId: z.string().optional(),
  startedAt: z.number().optional(),
  dismissedAt: z.number().optional(),
});

const proposalsPushSchema = z.object({
  parentSessionId: z.string(),
  proposals: z.array(proposalSchema),
});

export type SubsessionProposalCardStatus = SubsessionProposal['status'];

export interface SubsessionProposalCardState {
  title: string;
  prompt: string;
  status: SubsessionProposalCardStatus;
  busy: boolean;
  failed: boolean;
  start: () => Promise<void>;
  dismiss: () => Promise<void>;
}

export const useSubsessionProposalCard = (input: {
  sessionID: string;
  proposalId: string;
  fallbackTitle: string;
}): SubsessionProposalCardState => {
  const { sessionID, proposalId, fallbackTitle } = input;
  const [proposal, setProposal] = React.useState<SubsessionProposal | null>(null);
  const [missing, setMissing] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);

  const apply = React.useCallback((candidate: SubsessionProposal | undefined): void => {
    if (!candidate) {
      setMissing(true);
      return;
    }
    setMissing(false);
    setProposal(candidate);
  }, []);

  React.useEffect(() => {
    let active = true;
    void piClient.listSubsessionProposals(sessionID).then((proposals) => {
      if (active) apply(proposals.find((candidate) => candidate.proposalId === proposalId));
    }).catch(() => {
      if (active) setMissing(true);
    });
    const unsubscribe = piClient.subscribePushes((push) => {
      if (push.channel !== 'subsession.proposalsChanged') return;
      const parsed = proposalsPushSchema.safeParse(push.data);
      if (!parsed.success || parsed.data.parentSessionId !== sessionID) return;
      apply(parsed.data.proposals.find((candidate) => candidate.proposalId === proposalId));
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [apply, proposalId, sessionID]);

  const start = React.useCallback(async (): Promise<void> => {
    setBusy(true);
    setFailed(false);
    try {
      const session = await piClient.startSubsessionProposal(sessionID, proposalId);
      setProposal((current) => current ? { ...current, status: 'started', startedSessionId: session.sessionId } : current);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, [proposalId, sessionID]);

  const dismiss = React.useCallback(async (): Promise<void> => {
    setBusy(true);
    setFailed(false);
    try {
      await piClient.dismissSubsessionProposal(sessionID, proposalId);
      setProposal((current) => current ? { ...current, status: 'dismissed' } : current);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, [proposalId, sessionID]);

  return {
    title: proposal?.title ?? fallbackTitle,
    prompt: proposal?.prompt ?? '',
    status: missing ? 'expired' : proposal?.status ?? 'pending',
    busy,
    failed,
    start,
    dismiss,
  };
};
