import { selectIsModelMissingFromCatalog, useConfigStore } from '@/stores/useConfigStore';

export const useModelMissingFromCatalog = (
    directory: string | undefined,
    providerId: string | null | undefined,
    modelId: string | null | undefined,
): boolean => useConfigStore((state) => selectIsModelMissingFromCatalog(state, directory, providerId ?? '', modelId ?? ''));
