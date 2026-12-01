import type { ToolResultMessage } from '@earendil-works/pi-ai';
import type { AgentSession } from '@earendil-works/pi-coding-agent';
import type { SubagentExecutionResult, SubagentStatus } from '@pialo/contracts';

import { BUILTIN_AGENT_ROLES as BUILTIN_ROLES } from './agent-definitions.js';
import { applyLiveSubagentResult, type SubagentRecord } from './subagent-control.js';
import { listSafeSubagentFiles, readPersistedSubagentResult } from './subagents-persisted.js';
import type { SubagentResultRead, SubagentResultSnapshot } from './subagents-tools.js';

const SAFE_ID = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,198}[A-Za-z0-9])?$/;

interface ResultReadCandidate {
  sessionId: string;
  executionId: string;
  toolCallId: string;
  report: string;
  signal: AbortSignal | undefined;
  generation: number;
}

const settledStatus = (status: SubagentStatus): boolean => status === 'completed'
  || status === 'failed'
  || status === 'stopped'
  || status === 'interrupted';

export interface SubagentResultReaderDependencies {
  recordsOf: (sessionId: string) => Map<string, SubagentRecord>;
  root: (sessionId: string) => string;
  dataDir: string;
  agentDir: string;
  generation: () => number;
  sendCompletion?: ((sessionId: string, execution: SubagentExecutionResult) => void) | undefined;
  acknowledgeCompletion?: ((sessionId: string, executionId: string) => void) | undefined;
}

export function createSubagentResultReader(dependencies: SubagentResultReaderDependencies) {
  const candidates = new WeakMap<AgentSession, Map<string, ResultReadCandidate>>();

  const readResult = async (
    sessionId: string,
    childSessionId: string,
    executionId?: string,
  ): Promise<SubagentResultSnapshot | null> => {
    if (!SAFE_ID.test(sessionId) || !SAFE_ID.test(childSessionId)) return null;
    if (executionId !== undefined && !SAFE_ID.test(executionId)) return null;
    const live = dependencies.recordsOf(sessionId).get(childSessionId);
    if (live) {
      const effectiveId = executionId ?? live.executionId;
      const result = readPersistedSubagentResult(live.manager, Date.now(), BUILTIN_ROLES, effectiveId, [dependencies.dataDir, dependencies.agentDir]);
      if (!result) return null;
      if (effectiveId === live.executionId) applyLiveSubagentResult(result, live.summary);
      return {
        result,
        settled: result.execution.executionId !== undefined
          && (effectiveId === live.executionId ? live.executionSettled : settledStatus(result.execution.status)),
      };
    }
    const files = await listSafeSubagentFiles(dependencies.root(sessionId), childSessionId);
    for (const { manager, mtimeMs } of files) {
      const result = readPersistedSubagentResult(manager, mtimeMs, BUILTIN_ROLES, executionId, [dependencies.dataDir, dependencies.agentDir]);
      if (result) {
        return {
          result,
          settled: result.execution.executionId !== undefined && settledStatus(result.execution.status),
        };
      }
    }
    return null;
  };

  const result = async (
    sessionId: string,
    childSessionId: string,
    executionId?: string,
  ): Promise<SubagentExecutionResult | null> => (await readResult(sessionId, childSessionId, executionId))?.result ?? null;

  const track = (
    read: SubagentResultRead,
    sessionId: string,
    session: AgentSession,
    generation: number,
  ): void => {
    const byCall = candidates.get(session) ?? new Map<string, ResultReadCandidate>();
    byCall.set(read.toolCallId, {
      sessionId,
      executionId: read.executionId,
      toolCallId: read.toolCallId,
      report: read.report,
      signal: read.signal,
      generation,
    });
    candidates.set(session, byCall);
  };

  const confirm = (sessionId: string, session: AgentSession, results: readonly ToolResultMessage[]): void => {
    const byCall = candidates.get(session);
    if (!byCall) return;
    const visible = new Map<string, string>();
    for (const message of session.sessionManager.buildSessionProjection().messages) {
      if (message.role !== 'toolResult') continue;
      visible.set(message.toolCallId, message.content
        .flatMap((block) => (block.type === 'text' ? [block.text] : []))
        .join('\n'));
    }
    for (const result of results) {
      const candidate = byCall.get(result.toolCallId);
      if (!candidate) continue;
      byCall.delete(result.toolCallId);
      if (candidate.sessionId !== sessionId) continue;
      if (candidate.generation !== dependencies.generation()) continue;
      if (result.isError) continue;
      if (candidate.signal?.aborted === true) continue;
      if (visible.get(result.toolCallId) !== candidate.report) continue;
      dependencies.acknowledgeCompletion?.(sessionId, candidate.executionId);
    }
    if (byCall.size === 0) candidates.delete(session);
  };

  const notifyCompletion = async (parentSessionId: string, record: SubagentRecord, blocked: boolean): Promise<void> => {
    const notifiable = record.summary.status === 'completed'
      || record.summary.status === 'failed'
      || (record.summary.status === 'stopped' && record.stoppedBy !== 'system');
    if (blocked || record.delegationGeneration !== dependencies.generation() || !record.background || !notifiable) return;
    const execution = await result(parentSessionId, record.childSessionId, record.executionId);
    if (execution) dependencies.sendCompletion?.(parentSessionId, execution);
  };

  const readTools = (
    parentSessionId: string,
    sessionOf: () => AgentSession | undefined,
    generation: number,
  ) => ({
    readResult,
    trackResultRead: (read: SubagentResultRead): void => {
      const session = sessionOf();
      if (session) track(read, parentSessionId, session, generation);
    },
  });

  return { notifyCompletion, readTools, result, confirm };
}
