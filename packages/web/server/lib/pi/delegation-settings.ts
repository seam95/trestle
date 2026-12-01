import type { ActivationState, SubagentExecutionResult, WireJson } from '@pialo/contracts';

import { deferred } from '../shared/deferred.js';

import { activateLoadedCodemode } from './codemode-activation.js';
import { formatSubagentNotification } from './subagent-handback.js';
import type { PiSessionEntry } from './session-lifecycle.js';
import type { SessionQueue } from './session-queue.js';

export type BuiltinPluginSwitchKey = 'subagents' | 'subsessions';

const SWITCH_KEYS: readonly BuiltinPluginSwitchKey[] = ['subagents', 'subsessions'];

interface DelegationSettingDependencies {
  isEnabled: Record<BuiltinPluginSwitchKey, () => boolean>;
  stopActive: (key: BuiltinPluginSwitchKey) => Promise<void>;
  sessions: () => Iterable<PiSessionEntry>;
  inputQueue: () => Pick<SessionQueue, 'holdInputs' | 'resumeInputs'>;
  onChanged: () => void;
  sendCompletion?: (entry: PiSessionEntry, text: string, details: WireJson) => Promise<void>;
}

interface CompletionReport {
  executionId: string;
  text: string;
  details: WireJson;
  onDelivered?: (() => void) | undefined;
}

const COMPLETION_BATCH_DELAY_MS = 50;

interface SessionTransition {
  completion: ReturnType<typeof deferred<void>>;
  affectedKeys: Set<BuiltinPluginSwitchKey>;
  targets: Map<BuiltinPluginSwitchKey, number>;
  applied: Map<BuiltinPluginSwitchKey, number>;
  failedKeys: Set<BuiltinPluginSwitchKey>;
  inFlight?: Promise<void>;
}

const newTransition = (): SessionTransition => ({
  completion: deferred<void>(),
  affectedKeys: new Set(),
  targets: new Map(),
  applied: new Map(),
  failedKeys: new Set(),
});

export function createDelegationSettingController(dependencies: DelegationSettingDependencies) {
  const transitions = new Map<PiSessionEntry, SessionTransition>();
  let reports = new WeakMap<PiSessionEntry, Map<string, CompletionReport>>();
  let delivered = new WeakMap<PiSessionEntry, Set<string>>();
  const flushTimers = new WeakMap<PiSessionEntry, ReturnType<typeof setTimeout>>();
  const flushing = new WeakSet<PiSessionEntry>();
  const switches = {
    subagents: { generation: 0, stopping: false },
    subsessions: { generation: 0, stopping: false },
  };

  const isPendingForKey = (transition: SessionTransition, key: BuiltinPluginSwitchKey): boolean => {
    const target = transition.targets.get(key);
    return target !== undefined
      && !transition.failedKeys.has(key)
      && (transition.applied.get(key) ?? 0) < target;
  };

  const activationState = (key: BuiltinPluginSwitchKey = 'subagents'): ActivationState => {
    const progress = switches[key];
    const related = [...transitions.values()].filter((transition) => transition.affectedKeys.has(key));
    if (progress.stopping || related.some((transition) => isPendingForKey(transition, key))) return 'applying';
    if (related.some((transition) => transition.failedKeys.has(key))) return 'failed';
    return dependencies.isEnabled[key]() ? 'enabled' : 'disabled';
  };

  const flushReports = async (entry: PiSessionEntry): Promise<void> => {
    if (flushing.has(entry)) return;
    const pending = reports.get(entry);
    if (!pending || pending.size === 0) return;
    if (entry.disposed || entry.delegationTransition || !entry.session.isIdle || !dependencies.isEnabled.subagents()) return;
    const sent = delivered.get(entry) ?? new Set<string>();
    const flushReportsMap = reports;
    delivered.set(entry, sent);
    const fresh = [...pending.values()].filter((report) => !sent.has(report.executionId));
    reports.delete(entry);
    if (fresh.length === 0) return;
    flushing.add(entry);
    const only = fresh.length === 1 ? fresh[0] : undefined;
    try {
      await dependencies.sendCompletion?.(
        entry,
        fresh.map(({ text }) => text).join('\n\n'),
        only ? only.details : { completions: fresh.map(({ details }) => details) },
      );
      if (reports !== flushReportsMap) return;
      for (const report of fresh) {
        sent.add(report.executionId);
        report.onDelivered?.();
      }
      delivered.set(entry, sent);
      if (reports.get(entry)?.size) scheduleFlush(entry, COMPLETION_BATCH_DELAY_MS);
    } catch (error) {
      if (reports !== flushReportsMap) return;
      const restored = reports.get(entry) ?? new Map<string, CompletionReport>();
      for (const report of fresh) restored.set(report.executionId, report);
      reports.set(entry, restored);
      console.warn(`[pi] subagent report could not be delivered to ${entry.session.sessionId}`, error);
    } finally {
      flushing.delete(entry);
    }
  };

  const scheduleFlush = (entry: PiSessionEntry, delayMs: number): void => {
    if (flushTimers.has(entry)) return;
    const timer = setTimeout(() => {
      flushTimers.delete(entry);
      void flushReports(entry);
    }, delayMs);
    timer.unref?.();
    flushTimers.set(entry, timer);
  };

  const onSessionSettled = (entry: PiSessionEntry | undefined): void => {
    if (!entry) return;
    const timer = flushTimers.get(entry);
    if (timer) {
      clearTimeout(timer);
      flushTimers.delete(entry);
    }
    void flushReports(entry);
  };

  const enqueueSubagentCompletion = (entry: PiSessionEntry | undefined, execution: SubagentExecutionResult): void => {
    if (!entry || entry.disposed || !dependencies.isEnabled.subagents()) return;
    if (execution.execution.status === 'interrupted') return;
    if (execution.execution.status === 'stopped' && execution.execution.stoppedBy === 'system') return;
    const executionId = execution.execution.executionId ?? execution.childSessionId;
    if (delivered.get(entry)?.has(executionId)) return;
    const pending = reports.get(entry) ?? new Map<string, CompletionReport>();
    const details: WireJson = {
      childSessionId: execution.childSessionId,
      executionId,
      status: execution.execution.status,
    };
    if (execution.execution.stoppedBy !== undefined) details.stoppedBy = execution.execution.stoppedBy;
    if (execution.name !== undefined) details.name = execution.name;
    if (execution.worktree !== undefined) {
      details.worktreePath = execution.worktree.path;
      if (execution.worktree.branch !== null) details.worktreeBranch = execution.worktree.branch;
    }
    pending.set(executionId, {
      executionId,
      text: formatSubagentNotification(execution),
      details,
    });
    reports.set(entry, pending);
    scheduleFlush(entry, COMPLETION_BATCH_DELAY_MS);
  };

  const acknowledgeSubagentResult = (entry: PiSessionEntry | undefined, executionId: string): void => {
    if (!entry || entry.disposed) return;
    const sent = delivered.get(entry) ?? new Set<string>();
    sent.add(executionId);
    delivered.set(entry, sent);
    const pending = reports.get(entry);
    if (!pending) return;
    pending.delete(executionId);
    if (pending.size === 0) reports.delete(entry);
  };

  const finish = (entry: PiSessionEntry, transition: SessionTransition): void => {
    transitions.delete(entry);
    delete entry.delegationTransition;
    transition.completion.resolve();
    dependencies.onChanged();
    flushReports(entry);
  };

  const forget = (entry: PiSessionEntry): void => {
    const timer = flushTimers.get(entry);
    if (timer) clearTimeout(timer);
    flushTimers.delete(entry);
    reports.delete(entry);
    const transition = transitions.get(entry);
    if (transition) finish(entry, transition);
  };

  const pendingKeysOf = (transition: SessionTransition): BuiltinPluginSwitchKey[] => SWITCH_KEYS.filter((key) => {
    const target = transition.targets.get(key);
    return target !== undefined
      && (transition.applied.get(key) ?? 0) < target
      && !transition.failedKeys.has(key);
  });

  const advance = async (entry: PiSessionEntry, transition: SessionTransition): Promise<void> => {
    if (entry.disposed || transition.inFlight) return;
    if (!entry.session.isIdle || entry.inputAdmissions || entry.manualCompactionInProgress || entry.piCompactionInProgress) return;

    const pending = pendingKeysOf(transition);
    if (pending.length === 0) {
      if (transition.failedKeys.size === 0) finish(entry, transition);
      return;
    }
    const applying = pending.map((key) => [key, transition.targets.get(key) ?? 0] as const);
    const recovering = [...transition.failedKeys].map((key) => [key, transition.targets.get(key) ?? 0] as const);
    const reloading = Promise.resolve().then(async () => {
      if (entry.disposed) return;
      entry.pendingReload = null;
      await entry.session.reload();
      if (entry.disposed) return;
      activateLoadedCodemode(entry.session);
      await dependencies.inputQueue().resumeInputs(entry, () => !entry.disposed);
      for (const [key, generation] of applying) transition.applied.set(key, generation);
      for (const [key, generation] of recovering) {
        transition.failedKeys.delete(key);
        transition.applied.set(key, Math.max(transition.applied.get(key) ?? 0, generation));
      }
    });
    transition.inFlight = reloading;
    try {
      await reloading;
    } catch (error) {
      for (const [key] of applying) transition.failedKeys.add(key);
      console.warn(`[pi] built-in plugin reload failed for ${entry.session.sessionId}`, error);
      dependencies.onChanged();
    } finally {
      delete transition.inFlight;
      if (!entry.disposed) {
        if (pendingKeysOf(transition).length > 0) await advance(entry, transition);
        else if (transition.failedKeys.size === 0) finish(entry, transition);
        else dependencies.onChanged();
      }
    }
  };

  const apply = async (enabled: boolean, key: BuiltinPluginSwitchKey = 'subagents'): Promise<void> => {
    const progress = switches[key];
    const target = ++progress.generation;
    progress.stopping = !enabled;
    if (!enabled && key === 'subagents') {
      reports = new WeakMap();
      delivered = new WeakMap();
    }
    const entries = [...dependencies.sessions()].filter((entry) => !entry.disposed);
    for (const entry of entries) {
      dependencies.inputQueue().holdInputs(entry);
      const transition = transitions.get(entry) ?? newTransition();
      transition.targets.set(key, target);
      transition.affectedKeys.add(key);
      transition.failedKeys.delete(key);
      transitions.set(entry, transition);
      entry.delegationTransition = {
        advance: () => advance(entry, transition),
        dispose: () => forget(entry),
        ready: transition.completion.promise,
        failed: () => transition.failedKeys.size > 0,
      };
    }
    const stop = enabled ? Promise.resolve() : dependencies.stopActive(key);
    dependencies.onChanged();
    await Promise.all([stop, ...entries.map((entry) => entry.delegationTransition?.advance())]);
    if (progress.generation === target && progress.stopping) {
      progress.stopping = false;
      dependencies.onChanged();
    }
  };

  return { activationState, apply, acknowledgeSubagentResult, enqueueSubagentCompletion, onSessionSettled };
}
