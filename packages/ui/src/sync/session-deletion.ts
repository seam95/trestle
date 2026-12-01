import type { DeleteBatchResult, DeletePreview, SessionTarget } from '@pialo/contracts'

import { piClient } from '@/lib/pi/client'
import * as hostApi from '@/lib/pi/host-api'
import { getRuntimeKey } from '@/lib/runtime-switch'
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore'
import {
  cleanupDeletedChatDirectory,
  cleanupReviewMetadataBeforeDelete,
  finalizeConfirmedSessionDeletion,
  getSessionDirectory,
  isStaleRuntime,
  planChatDirectoryCleanup,
} from './session-actions'

export type DeletionOutcome =
  | { kind: 'deleted'; deletedIds: string[] }
  | { kind: 'partial'; batchId: string; deletedIds: string[]; pendingIds: string[] }
  | { kind: 'changed'; message: string }
  | { kind: 'refused'; message: string }
  | { kind: 'failed'; error: unknown }

const failed = (error: unknown): DeletionOutcome => ({ kind: 'failed', error })

const finishDeleted = async (ids: readonly string[], expectedRuntimeKey: string): Promise<void> => {
  const { entityById } = useGlobalSessionsStore.getState()
  const plans = ids.map((sessionId) => {
    const directory = getSessionDirectory(sessionId)
    const plan = planChatDirectoryCleanup(sessionId, entityById.get(sessionId) ?? null, directory)
    return { sessionId, directory, plan }
  })
  for (const { sessionId, directory, plan } of plans) {
    finalizeConfirmedSessionDeletion(sessionId, directory, expectedRuntimeKey)
    await cleanupDeletedChatDirectory(plan)
  }
}

const outcomeOf = (batch: DeleteBatchResult): DeletionOutcome => (batch.pendingIds.length === 0
  ? { kind: 'deleted', deletedIds: batch.deletedIds }
  : { kind: 'partial', batchId: batch.batchId, deletedIds: batch.deletedIds, pendingIds: batch.pendingIds })

const settle = async (answer: hostApi.DeleteConfirmationAnswer, expectedRuntimeKey: string): Promise<DeletionOutcome> => {
  if (!answer.ok) return { kind: answer.reason === 'preview_changed' ? 'changed' : 'refused', message: answer.message }
  const outcome = outcomeOf(answer.batch)
  if (isStaleRuntime(expectedRuntimeKey)) return outcome
  await finishDeleted(answer.batch.deletedIds, expectedRuntimeKey)
  return outcome
}

export async function previewSessionDeletion(roots: SessionTarget[]): Promise<DeletePreview> {
  return hostApi.previewDeleteSessions(piClient, roots)
}

export async function confirmSessionDeletion(input: {
  roots: SessionTarget[]
  version: string
  targets?: readonly SessionTarget[]
  expectedRuntimeKey?: string
  subsessionPolicy?: 'delete' | 'detach'
}): Promise<DeletionOutcome> {
  const expectedRuntimeKey = input.expectedRuntimeKey ?? getRuntimeKey()
  try {
    const cleanupTargets = input.subsessionPolicy === 'detach' ? input.roots : input.targets ?? input.roots
    for (const target of cleanupTargets) {
      await cleanupReviewMetadataBeforeDelete(target.sessionId, target.directory, expectedRuntimeKey)
    }
    const policy = input.subsessionPolicy === undefined ? {} : { subsessionPolicy: input.subsessionPolicy }
    return await settle(await hostApi.confirmDeleteSessions(piClient, { roots: input.roots, version: input.version, ...policy }), expectedRuntimeKey)
  } catch (error) {
    return failed(error)
  }
}

export async function detachSessionSubsessions(roots: SessionTarget[]): Promise<string[]> {
  return (await hostApi.detachSubsessions(piClient, roots)).detachedIds
}

export async function retrySessionDeletion(batchId: string, expectedRuntimeKey = getRuntimeKey()): Promise<DeletionOutcome> {
  try {
    return await settle(await hostApi.retryDeleteBatch(piClient, batchId), expectedRuntimeKey)
  } catch (error) {
    return failed(error)
  }
}

export async function cancelSessionDeletion(batchId: string): Promise<DeletionOutcome> {
  try {
    const answer = await hostApi.cancelDeleteBatch(piClient, batchId);
    if (!answer.ok) return { kind: answer.reason === 'preview_changed' ? 'changed' : 'refused', message: answer.message };
    return outcomeOf(answer.batch);
  } catch (error) {
    return failed(error);
  }
}
