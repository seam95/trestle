import { beforeEach, expect, test } from 'bun:test';
import { useSelectionStore } from './selection-store';
import { getRuntimeApiBaseUrl, getRuntimeKey, switchRuntimeEndpoint } from '@/lib/runtime-switch';

beforeEach(() => {
  useSelectionStore.setState({
    sessionModelSelections: new Map(),
    sessionPickedModels: new Map(),
    sessionFollowedModels: new Map(),
    sessionModelEfforts: new Map(),
  });
});

test('only explicit model picks grant unsent intent, settled by the matching send or session cleanup', () => {
  const store = useSelectionStore.getState();
  store.saveSessionModelSelection('one', 'p', 'restored');
  expect(store.getSessionModelPick('one')).toBeNull();
  store.pickSessionModel('one', 'p', 'picked');
  store.captureSessionModelPickSettlement('one', 'p', 'old')();
  expect(store.getSessionModelPick('one')).toEqual({ providerId: 'p', modelId: 'picked' });
  store.captureSessionModelPickSettlement('one', 'p', 'picked')();
  expect(store.getSessionModelPick('one')).toBeNull();
  store.pickSessionModel('one', 'p', 'picked');
  store.clearSessionSelections('one');
  expect(store.getSessionModelPick('one')).toBeNull();
});

test('settlement follows its runtime and preserves newer picks, including the same model picked again', () => {
  const runtimeKey = getRuntimeKey();
  const apiBaseUrl = getRuntimeApiBaseUrl();
  const store = useSelectionStore.getState();
  try {
    store.pickSessionModel('one', 'p', 'picked');
    const settle = store.captureSessionModelPickSettlement('one', 'p', 'picked');
    switchRuntimeEndpoint({ apiBaseUrl: 'https://model-other.test', runtimeKey: 'model-other' });
    store.pickSessionModel('one', 'p', 'picked');
    settle();
    expect(store.getSessionModelPick('one')).toEqual({ providerId: 'p', modelId: 'picked' });
    switchRuntimeEndpoint({ apiBaseUrl, runtimeKey });
    expect(store.getSessionModelPick('one')).toBeNull();

    for (const model of ['newer', 'picked']) {
      store.pickSessionModel('one', 'p', 'picked');
      const settleOlder = store.captureSessionModelPickSettlement('one', 'p', 'picked');
      store.pickSessionModel('one', 'p', model);
      settleOlder();
      expect(store.getSessionModelPick('one')).toEqual({ providerId: 'p', modelId: model });
    }
  } finally {
    switchRuntimeEndpoint({ apiBaseUrl, runtimeKey });
  }
});

test('a session model switch counts only against a model already reconciled', () => {
  const store = useSelectionStore.getState();
  // Nothing reconciled yet: no evidence of a switch, a disagreeing pick stays.
  expect(store.isSessionModelSwitched('one', 'p/a#')).toBe(false);
  store.markSessionModelFollowed('one', 'p/a#');
  expect(store.isSessionModelSwitched('one', 'p/a#')).toBe(false);
  expect(store.isSessionModelSwitched('one', 'p/b#')).toBe(true);
  expect(store.isSessionModelSwitched('one', 'p/a#high')).toBe(true);
  const { partialize, merge } = useSelectionStore.persist.getOptions();
  if (!partialize || !merge) throw new Error('Expected persisted selection options');
  const saved = JSON.parse(JSON.stringify(partialize(useSelectionStore.getState())));
  useSelectionStore.setState({ sessionFollowedModels: new Map() });
  useSelectionStore.setState(merge(saved, useSelectionStore.getState()));
  expect(store.isSessionModelSwitched('one', 'p/b#')).toBe(true);
  store.clearSessionSelections('one');
  expect(store.isSessionModelSwitched('one', 'p/b#')).toBe(false);
});
