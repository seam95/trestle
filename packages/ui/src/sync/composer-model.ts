import { effortMemoryKey, resolveEffortForModelSelection } from '@/lib/modelEfforts';
import { modelVariantNames } from '@/lib/modelVariants';
import { extractSessionRecordModelChoice, findLatestUserModelChoice, type UserModelChoice } from '@/lib/messages/userModelChoice';
import { findCatalogModel, type Session } from '@/lib/pi/model';
import { useConfigStore } from '@/stores/useConfigStore';
import { selectProvidersForDirectory } from '@/stores/config/selectors';
import { toConfigDirectoryKey } from '@/stores/config/directories';
import { hasLiveCatalog } from '@/stores/config/directorySnapshots';
import { useUIStore } from '@/stores/useUIStore';
import { getSessionMaterializationStatus } from './materialization';
import { useSelectionStore } from './selection-store';
import { getAllSyncSessionMap, getDirectoryState } from './sync-refs';

export function sessionRecordModelKey(record: UserModelChoice): string {
    return `${record.providerID}/${record.modelID}#${record.variant ?? ''}`;
}

export function isFollowedSessionModel(record: UserModelChoice, followed: string | undefined): boolean {
    return followed?.slice(0, followed.lastIndexOf('#')) === `${record.providerID}/${record.modelID}`;
}

type SelectionStore = ReturnType<typeof useSelectionStore.getState>;
type SavedSelection = {
    saved: NonNullable<ReturnType<SelectionStore['getSessionModelSelection']>> | undefined;
    picked: ReturnType<SelectionStore['getSessionModelPick']> | undefined;
    followed: string | undefined;
    effort: ReturnType<SelectionStore['getSessionModelEffort']>;
};

export function resolveSessionComposerModel(
    directory: string | undefined,
    record: UserModelChoice | null,
    history: UserModelChoice | null,
    { saved, picked, followed, effort }: SavedSelection,
    config: ReturnType<typeof useConfigStore.getState>,
    rememberedEfforts: ReturnType<typeof useUIStore.getState>['lastUsedEfforts'],
) {
    const authoritative = record?.providerID && record.modelID ? record : null;
    const source = authoritative ?? history;
    const sourceModel = source?.providerID && source.modelID
        ? { providerId: source.providerID, modelId: source.modelID }
        : null;
    const useSaved = !authoritative || isFollowedSessionModel(authoritative, followed);
    const model = picked ?? (useSaved ? saved : null) ?? sourceModel;
    if (!model) return null;

    const { providerId, modelId } = model;
    const catalogModel = findCatalogModel(selectProvidersForDirectory(config, directory).find((provider) => provider.id === providerId)?.models, modelId);
    const variants = modelVariantNames(catalogModel);
    const heldVariant = effort?.providerId === providerId && effort.modelId === modelId ? effort.variant : undefined;
    const sourceVariant = source?.providerID === providerId && source.modelID === modelId ? source.variant : undefined;
    const inheritedVariant = sourceVariant === 'default' ? null : sourceVariant ?? resolveEffortForModelSelection({
        providerID: providerId,
        modelID: modelId,
        variants,
        configuredVariant: config.getDefaultVariantForModel(providerId, modelId, directory),
        rememberedEffort: rememberedEfforts?.[effortMemoryKey(providerId, modelId)],
    });
    const catalogReady = hasLiveCatalog(config, directory ? toConfigDirectoryKey(directory) : config.activeDirectoryKey);
    const usable = (value: string | null | undefined) =>
        !catalogReady || !catalogModel || typeof value !== 'string' || variants.includes(value);
    const override = usable(heldVariant) ? heldVariant : undefined;
    const variant = override !== undefined ? override : usable(inheritedVariant) ? inheritedVariant : undefined;
    return {
        providerId, modelId, variant,
        effortOverride: override,
    };
}

export function readSessionComposerModel(sessionId: string, directory: string | undefined, record?: Session) {
    const state = getDirectoryState(directory);
    const recordChoice = extractSessionRecordModelChoice(record
        ?? state?.session.find((session) => session.id === sessionId)
        ?? getAllSyncSessionMap().get(sessionId));
    const history = !recordChoice && state && getSessionMaterializationStatus(state, sessionId).renderable
        ? findLatestUserModelChoice(state.message[sessionId] ?? [], (id) => state.part[id])
        : null;
    const selections = useSelectionStore.getState();
    return resolveSessionComposerModel(directory, recordChoice, history, {
        saved: selections.sessionModelSelections.get(sessionId),
        picked: selections.getSessionModelPick(sessionId),
        followed: selections.sessionFollowedModels.get(sessionId),
        effort: selections.getSessionModelEffort(sessionId),
    }, useConfigStore.getState(), useUIStore.getState().lastUsedEfforts);
}
