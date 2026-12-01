import { findCatalogModel } from '@/lib/pi/model';
import { rememberEffort } from '@/lib/modelEfforts';
import { modelVariantNames, nextThinkingVariant } from '@/lib/modelVariants';
import { selectProvidersForDirectory, useConfigStore } from '@/stores/useConfigStore';
import { readSessionComposerModel } from '@/sync/composer-model';
import { useSelectionStore } from '@/sync/selection-store';
import { useSessionUIStore } from '@/sync/session-ui-store';

export const cycleThinkingVariant = (sessionId: string | null | undefined): boolean => {
  const config = useConfigStore.getState();
  if (sessionId) {
    const directory = useSessionUIStore.getState().getDirectoryForSession(sessionId) ?? undefined;
    const selection = readSessionComposerModel(sessionId, directory);
    if (!selection) return false;
    const { providerId, modelId, variant } = selection;
    const provider = selectProvidersForDirectory(config, directory).find((entry) => entry.id === providerId);
    const variants = modelVariantNames(findCatalogModel(provider?.models, modelId));
    if (variants.length === 0) return false;
    const next = nextThinkingVariant(variants, variant);
    useSelectionStore.getState().setSessionModelEffort(sessionId, providerId, modelId, next);
    rememberEffort(providerId, modelId, next);
    return true;
  }
  if (config.getCurrentModelVariants().length === 0) return false;
  config.cycleCurrentVariant();
  return true;
};
