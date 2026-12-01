import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { DeleteBatchResult, DeletePreview, SessionTarget, WsMethodName } from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';
import { deletionNeedsConfirmation } from '@/lib/pi/host-api';
import { PiWsClient, PiWsError } from '@/lib/pi/ws-client';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { resetSessionActionFailures, takeSessionActionFailure } from './session-action-failures';
import { deleteSession } from './session-actions';

import {
  cancelSessionDeletion,
  confirmSessionDeletion,
  previewSessionDeletion,
  retrySessionDeletion,
} from './session-deletion';

const hostMethods = {
  deleteSession: piClient.deleteSession,
  getSession: piClient.getSession,
  connection: piClient.connection,
};

const parent: SessionTarget = { sessionId: 'parent', directory: '/repo' };
const preview: DeletePreview = {
  version: 'v1',
  sessions: [
    { sessionId: 'child', directory: '/repo', title: 'child', archived: false },
    { sessionId: 'parent', directory: '/repo', title: 'parent', archived: false },
  ],
  subsessionCount: 1,
};
const confirmationRequired = () => new PiWsError('session.delete', 'This session has subsessions.', 'DELETE_CONFIRMATION_REQUIRED');

let requests: WsMethodName[];
let confirmations: ConfirmationParams[];
let batch: DeleteBatchResult;
let refusal: PiWsError | null;

type ConfirmationParams = { roots: SessionTarget[]; version: string };

const answer = (method: WsMethodName, params: ConfirmationParams): DeletePreview | DeleteBatchResult => {
  requests.push(method);
  if (method === 'session.previewDelete') return { ...preview, sessions: preview.sessions.map((session) => ({ ...session })) };
  const result: DeleteBatchResult = { ...batch, deletedIds: [...batch.deletedIds], pendingIds: [...batch.pendingIds] };
  if (method !== 'session.confirmDelete') return result;
  confirmations.push(params);
  if (refusal) throw refusal;
  return result;
};

beforeEach(() => {
  requests = [];
  confirmations = [];
  refusal = null;
  batch = { batchId: 'batch-1', deletedIds: ['child', 'parent'], pendingIds: [] };
  piClient.deleteSession = async (sessionId) => {
    if (sessionId === 'parent') throw confirmationRequired();
    return true;
  };
  piClient.getSession = async () => {
    throw new Error('fixture: no session lookup');
  };
  const socket = new PiWsClient({});
  // SAFETY: the deletion module only sends preview, confirm, retry and cancel on this connection, and never subscribes on it.
  socket.request = (method, params) => Promise.resolve(answer(method, params as ConfirmationParams));
  piClient.connection = () => socket;
});

afterEach(() => {
  Object.assign(piClient, hostMethods);
  resetSessionActionFailures();
});

test('a standalone session deletes directly while a parent never silently previews or confirms', async () => {
  expect(await deleteSession('child', { expectedRuntimeKey: getRuntimeKey() })).toBe(true);
  expect(requests).toEqual([]);

  expect(await deleteSession('parent', { expectedRuntimeKey: getRuntimeKey() })).toBe(false);
  expect(requests).toEqual([]);
  const failure = takeSessionActionFailure(['parent']);
  expect(failure).not.toBeNull();
  expect(deletionNeedsConfirmation(failure)).toBe(true);
});

test('explicit preview and confirmation delete the subtree after the user confirms', async () => {
  const scope = await previewSessionDeletion([parent]);
  expect(scope.version).toBe('v1');
  expect(scope.subsessionCount).toBe(1);

  const outcome = await confirmSessionDeletion({
    roots: [parent],
    version: scope.version,
    targets: scope.sessions,
    expectedRuntimeKey: getRuntimeKey(),
  });
  expect(outcome).toEqual({ kind: 'deleted', deletedIds: ['child', 'parent'] });
  expect(requests).toEqual(['session.previewDelete', 'session.confirmDelete']);
  expect(confirmations).toEqual([{ roots: [parent], version: 'v1' }]);
});

test('a host refusal on confirmation is surfaced as refused', async () => {
  refusal = new PiWsError('session.confirmDelete', 'Only the interactive UI can confirm.', 'DELETE_CONFIRMATION_REQUIRED');

  const outcome = await confirmSessionDeletion({ roots: [parent], version: 'v1', expectedRuntimeKey: getRuntimeKey() });
  expect(outcome).toMatchObject({ kind: 'refused' });
});

test('a partial batch stays available until its retry finishes it', async () => {
  batch = { batchId: 'batch-1', deletedIds: ['child'], pendingIds: ['parent'] };
  const outcome = await confirmSessionDeletion({ roots: [parent], version: 'v1', expectedRuntimeKey: getRuntimeKey() });

  expect(outcome).toEqual({ kind: 'partial', batchId: 'batch-1', deletedIds: ['child'], pendingIds: ['parent'] });

  batch = { batchId: 'batch-1', deletedIds: ['child', 'parent'], pendingIds: [] };
  expect(await retrySessionDeletion('batch-1', getRuntimeKey())).toMatchObject({ kind: 'deleted', deletedIds: ['child', 'parent'] });
  expect(requests).toEqual(['session.confirmDelete', 'session.retryDeleteBatch']);
});

test('cancelling a partial batch keeps its remaining sessions', async () => {
  batch = { batchId: 'batch-1', deletedIds: ['child'], pendingIds: ['parent'] };
  await confirmSessionDeletion({ roots: [parent], version: 'v1', expectedRuntimeKey: getRuntimeKey() });

  const cancelled = await cancelSessionDeletion('batch-1');

  expect(cancelled).toEqual({ kind: 'partial', batchId: 'batch-1', deletedIds: ['child'], pendingIds: ['parent'] });
  expect(requests).toEqual(['session.confirmDelete', 'session.cancelDeleteBatch']);
});

test('a changed scope is reported as changed and leaves the confirmation to the caller', async () => {
  refusal = new PiWsError('session.confirmDelete', 'The sessions to delete changed since the preview.', 'DELETE_PREVIEW_CHANGED');

  const outcome = await confirmSessionDeletion({ roots: [parent], version: 'v1', expectedRuntimeKey: getRuntimeKey() });

  expect(outcome).toMatchObject({ kind: 'changed' });
  expect(requests).toEqual(['session.confirmDelete']);
});
