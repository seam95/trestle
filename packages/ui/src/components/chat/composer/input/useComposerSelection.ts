import type { useComposerSessionScope } from './useComposerSessionScope';
import type { useComposerEditorState } from './useComposerEditorState';
import type { useComposerColumn } from './useComposerColumn';
import React from 'react';
import { resolveModelMetadata, selectProvidersForDirectory, useConfigStore } from '@/stores/useConfigStore';
import { useSessionComposerModel } from '../../useSessionComposerModel';
import { useChatSessionSelection } from '../../chatColumnSession';
import { useUIStore } from '@/stores/useUIStore';
import { useSelectionStore } from '@/sync/selection-store';
import { btwModelAvailability, resolveBtwSelection } from '@/stores/useBtwStore';
import { usePinnedComposerSelection } from '../../pinnedComposerSelection';
import { findCatalogModel } from '@/lib/pi/model';
import { useKeybinds } from '@/hooks/useKeybind';
import { getNextFavoriteModel } from '@/lib/modelRefs';
import { modelVariantNames, nextThinkingVariant } from '@/lib/modelVariants';
import { effortMemoryKey, rememberEffort } from '@/lib/modelEfforts';

type Dependencies = {
    column: Pick<ReturnType<typeof useComposerColumn>, 'columnPinned'>;
    editorState: Pick<ReturnType<typeof useComposerEditorState>, 'composerFormRef'>;
    sessionScope: Pick<ReturnType<typeof useComposerSessionScope>, 'currentSessionId' | 'currentSessionDirectoryForSync' | 'currentDirectory' | 'isBtwActive' | 'btwComposerSessionId' | 'btwModelSelection'>;
};

export function useComposerSelection({
    column, editorState, sessionScope,
}: Dependencies) {
    const { columnPinned } = column;
    const { composerFormRef } = editorState;
    const {
        currentSessionId, currentSessionDirectoryForSync, currentDirectory, isBtwActive, btwComposerSessionId, btwModelSelection,
    } = sessionScope;

    const sessionDirectory = useChatSessionSelection().directory ?? currentSessionDirectoryForSync ?? currentDirectory ?? undefined;
    const pinnedComposerSelection = usePinnedComposerSelection({
        enabled: columnPinned,
        sessionId: currentSessionId,
        directory: sessionDirectory ?? null,
    });

    const mailboxTarget = columnPinned ? currentSessionId : null;

    const shownSessionId = isBtwActive ? btwComposerSessionId : currentSessionId;

    const configProviderId = useConfigStore((state) => state.currentProviderId);

    const configModelId = useConfigStore((state) => state.currentModelId);

    const configCatalogLoaded = useConfigStore((state) => state.providersLoaded);

    const mainSessionId = columnPinned ? null : currentSessionId;
    const sessionModel = useSessionComposerModel(mainSessionId, sessionDirectory);
    const currentProviderId = mainSessionId ? sessionModel?.providerId ?? '' : pinnedComposerSelection?.model?.providerId ?? configProviderId;
    const currentModelId = mainSessionId ? sessionModel?.modelId ?? '' : pinnedComposerSelection?.model?.modelId ?? configModelId;

    const modelsMetadata = useConfigStore((state) => state.modelsMetadata);
    const providerCatalog = useConfigStore((state) => selectProvidersForDirectory(state, currentSessionId ? sessionDirectory : undefined));
    const currentModel = findCatalogModel(providerCatalog.find((provider) => provider.id === currentProviderId)?.models, currentModelId);

    const autoReady = true;

    const currentModelMetadata = React.useMemo(
        () => currentProviderId && currentModelId
            ? resolveModelMetadata(modelsMetadata, providerCatalog, currentProviderId, currentModelId)
            : undefined,
        [currentProviderId, currentModelId, modelsMetadata, providerCatalog],
    );

    const configVariant = useConfigStore((state) => state.currentVariant);

    const currentVariant = mainSessionId ? sessionModel?.variant
        : pinnedComposerSelection ? pinnedComposerSelection.variant : configVariant;

    const currentVariantSelection = useConfigStore((state) => state.currentVariantSelection);

    const lastUsedEfforts = useUIStore((state) => state.lastUsedEfforts);

    const btwSavedVariant = btwModelSelection
        ? lastUsedEfforts?.[effortMemoryKey(btwModelSelection.providerId, btwModelSelection.modelId)]
        : undefined;

    const btwComposerVariant = pinnedComposerSelection
        ? pinnedComposerSelection.variant
        : mainSessionId ? currentVariant
        : currentVariantSelection.override === null ? null : currentVariantSelection.override ?? configVariant;

    const effectiveBtwSelection = React.useMemo(() => resolveBtwSelection({
        isModelAvailable: btwModelAvailability(providerCatalog, autoReady),
        savedModel: btwModelSelection,
        savedVariant: btwSavedVariant,
        composerModel: currentProviderId && currentModelId ? { providerId: currentProviderId, modelId: currentModelId } : null,
        composerVariant: btwComposerVariant,
    }), [autoReady, btwComposerVariant, btwModelSelection, btwSavedVariant, currentModelId, currentProviderId, providerCatalog]);

    React.useEffect(() => {
        const { model } = effectiveBtwSelection;
        if (!isBtwActive || !btwComposerSessionId || !model) return;
        const selections = useSelectionStore.getState();
        if (selections.getSessionModelSelection(btwComposerSessionId)) return;
        selections.saveSessionModelSelection(btwComposerSessionId, model.providerId, model.modelId);
    }, [btwComposerSessionId, effectiveBtwSelection, isBtwActive]);

    const [btwModelSelectorOpen, setBtwModelSelectorOpen] = React.useState(false);

    if (!isBtwActive && btwModelSelectorOpen) setBtwModelSelectorOpen(false);

    const isBtwKey = (event: KeyboardEvent): boolean => {
        const keyColumn = event.target instanceof Element ? event.target.closest('[data-chat-column="pinned"]') : null;
        if (columnPinned ? !keyColumn?.contains(composerFormRef.current) : keyColumn) return false;
        const ui = useUIStore.getState();
        return !(ui.isSettingsDialogOpen
            || ui.isCommandPaletteOpen
            || ui.isHelpDialogOpen
            || ui.isSessionSwitcherOpen
            || ui.isAboutDialogOpen);
    };

    const cycleBtwFavoriteModel = (event: KeyboardEvent, delta: number): boolean | void => {
        if (!isBtwKey(event) || !btwComposerSessionId) return false;
        const ui = useUIStore.getState();
        const { model } = effectiveBtwSelection;
        const next = getNextFavoriteModel(
            ui.favoriteModels,
            providerCatalog,
            ui.hiddenModels,
            { providerID: model?.providerId ?? '', modelID: model?.modelId ?? '' },
            delta,
        );
        if (!next) return false;
        const selections = useSelectionStore.getState();
        selections.saveSessionModelSelection(btwComposerSessionId, next.providerID, next.modelID);
        selections.pickSessionModel(btwComposerSessionId, next.providerID, next.modelID);
    };

    const cycleBtwThinkingVariant = (event: KeyboardEvent): boolean | void => {
        if (!isBtwKey(event) || !btwComposerSessionId) return false;
        const { model, variant } = effectiveBtwSelection;
        if (!model) return false;
        const variants = modelVariantNames(findCatalogModel(providerCatalog.find((provider) => provider.id === model.providerId)?.models, model.modelId));
        if (variants.length === 0) return false;
        rememberEffort(model.providerId, model.modelId, nextThinkingVariant(variants, variant) ?? null);
    };

    useKeybinds(isBtwActive ? {
        open_model_selector: (event) => {
            if (!isBtwKey(event) || !btwComposerSessionId) return false;
            setBtwModelSelectorOpen((open) => !open);
        },
        cycle_thinking_variant: cycleBtwThinkingVariant,
        cycle_favorite_model_forward: (event) => cycleBtwFavoriteModel(event, 1),
        cycle_favorite_model_backward: (event) => cycleBtwFavoriteModel(event, -1),
    } : {});

    return {
        currentProviderId, currentModelId, currentModelMetadata, mailboxTarget, shownSessionId,
        currentVariant, hasCurrentModelVariants: modelVariantNames(currentModel).length > 0, effectiveBtwSelection, configCatalogLoaded,
        btwModelSelectorOpen, setBtwModelSelectorOpen, pinnedComposerSelection,
    };
}
