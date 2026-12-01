import { beforeEach, describe, expect, test } from 'bun:test';
import { btwModelAvailability, resolveBtwSelection, useBtwStore } from './useBtwStore';
import { useSelectionStore } from '@/sync/selection-store';

const composerModel = { providerId: 'openai', modelId: 'gpt-5.6-terra' };
const input = {
  savedModel: null,
  composerModel,
  composerVariant: 'medium',
};

describe('useBtwStore', () => {
  beforeEach(() => {
    useBtwStore.setState({ byParent: {} });
  });

  test('starts empty', () => {
    expect(useBtwStore.getState().byParent).toEqual({});
  });

  test('setPanelState merges patches per parent', () => {
    useBtwStore.getState().setPanelState('parent-1', { creating: true });
    useBtwStore.getState().setPanelState('parent-1', { collapsed: true });
    expect(useBtwStore.getState().byParent['parent-1']).toEqual({ creating: true, collapsed: true });
  });

  test('parents are independent', () => {
    useBtwStore.getState().setPanelState('parent-1', { collapsed: true });
    useBtwStore.getState().setPanelState('parent-2', { destroying: true });
    expect(useBtwStore.getState().byParent['parent-1']).toEqual({ collapsed: true });
    expect(useBtwStore.getState().byParent['parent-2']).toEqual({ destroying: true });
  });

  test('clearPanelState removes only its parent entry', () => {
    useBtwStore.getState().setPanelState('parent-1', { collapsed: true });
    useBtwStore.getState().setPanelState('parent-2', { collapsed: true });
    useBtwStore.getState().clearPanelState('parent-1');
    expect(useBtwStore.getState().byParent).toEqual({ 'parent-2': { collapsed: true } });
  });

  test('clearPanelState on an unknown parent is a no-op', () => {
    const before = useBtwStore.getState().byParent;
    useBtwStore.getState().clearPanelState('missing');
    expect(useBtwStore.getState().byParent).toBe(before);
  });

  test('inherits model and effort from the main composer', () => {
    expect(resolveBtwSelection(input)).toEqual({ model: composerModel, variant: 'medium' });
    expect(resolveBtwSelection({ ...input, composerVariant: null }).variant).toBeNull();
    expect(resolveBtwSelection({ ...input, composerModel: null }).model).toBeNull();
  });

  test('prefers the saved BTW selection over the current composer', () => {
    const savedModel = { providerId: 'one', modelId: 'selected' };
    expect(resolveBtwSelection({ ...input, savedModel, savedVariant: null }))
      .toEqual({ model: savedModel, variant: null });
    expect(resolveBtwSelection({ ...input, savedModel }).variant).toBe(undefined);
  });

  test('publishes BTW model edits and cancellation without changing the parent', () => {
    const store = useSelectionStore.getState();
    const parent = 'selection-cleanup-parent';
    const pending = `btw-pending:${parent}`;
    for (const session of [parent, pending]) {
      store.saveSessionModelSelection(session, 'one', 'model');
    }
    const observed: Array<string | null> = [];
    const unsubscribe = useSelectionStore.subscribe((state) => {
      observed.push(state.getSessionModelSelection(pending)?.modelId ?? null);
    });
    try {
      store.saveSessionModelSelection(pending, 'one', 'other');
      store.clearSessionSelections(pending);
    } finally {
      unsubscribe();
    }
    expect(observed).toEqual(['other', null]);
    expect(store.getSessionModelSelection(pending)).toBeNull();
    expect(store.getSessionModelSelection(parent)).toEqual({ providerId: 'one', modelId: 'model' });
  });
});

const COMPOSER = { providerId: 'omniroute', modelId: 'orchestrator' };
const SAVED_DEAD = { providerId: 'omniroute-live', modelId: 'orchestrator' };

describe('resolveBtwSelection with a live-catalog check', () => {
  test('falls back to the composer model when the saved model is not in the live catalog', () => {
    const selection = resolveBtwSelection({
      savedModel: SAVED_DEAD,
      savedVariant: 'high',
      composerModel: COMPOSER,
      composerVariant: 'high',
      isModelAvailable: (model) => model.providerId === 'omniroute',
    });
    expect(selection.model).toEqual(COMPOSER);
    expect(selection.variant).toBe('high');
  });

  test('keeps a saved model the live catalog still offers', () => {
    const selection = resolveBtwSelection({
      savedModel: COMPOSER,
      savedVariant: 'high',
      composerModel: COMPOSER,
      composerVariant: 'low',
      isModelAvailable: () => true,
    });
    expect(selection.model).toEqual(COMPOSER);
    expect(selection.variant).toBe('high');
  });

  test('keeps the saved model when no availability check is provided', () => {
    const selection = resolveBtwSelection({
      savedModel: SAVED_DEAD,
      savedVariant: 'high',
      composerModel: COMPOSER,
      composerVariant: 'high',
    });
    expect(selection.model).toEqual(SAVED_DEAD);
    expect(selection.variant).toBe('high');
  });

  test('a dead saved model takes the composer model and variant', () => {
    const selection = resolveBtwSelection({
      savedModel: SAVED_DEAD,
      savedVariant: 'high',
      composerModel: COMPOSER,
      composerVariant: null,
      isModelAvailable: () => false,
    });
    expect(selection.model).toEqual(COMPOSER);
    expect(selection.variant).toBe(null);
  });
});

describe('btwModelAvailability', () => {
  const catalog = [{ id: 'omniroute', models: [{ id: 'orchestrator', modelID: 'orchestrator' }] }];

  test('offers no check while the catalog is empty, so the saved model wins', () => {
    expect(btwModelAvailability([], true)).toBeUndefined();
  });

  test('accepts catalog models and rejects models the catalog no longer has', () => {
    const isAvailable = btwModelAvailability(catalog, false);
    expect(isAvailable?.(COMPOSER)).toBe(true);
    expect(isAvailable?.(SAVED_DEAD)).toBe(false);
  });
});
