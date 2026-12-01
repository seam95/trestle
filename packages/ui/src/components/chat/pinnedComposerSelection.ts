import React from 'react';
import type { Session } from '@/lib/pi/model';
import type { BtwSelection } from '@/stores/useBtwStore';
import { useSelectionStore } from '@/sync/selection-store';
import { useSession } from '@/sync/sync-context';

const isNoEffort = (variant: string) => variant === 'default';

const recordVariant = (record: Pick<Session, 'model'> | undefined): string | undefined => {
    const variant = record?.model?.variant?.trim();
    return variant && !isNoEffort(variant) ? variant : undefined;
};

const savedPick = (variant: string | null): string | null => (
    variant !== null && isNoEffort(variant.trim()) ? null : variant
);

export const resolvePinnedComposerSelection = ({ savedModel, savedVariant, record }: {
    savedModel: { providerId: string; modelId: string } | null;
    savedVariant: string | null | undefined;
    record: Pick<Session, 'model'> | undefined;
}): BtwSelection => {
    const recordModel = record?.model?.providerID && record.model.id
        ? { providerId: record.model.providerID, modelId: record.model.id }
        : null;
    const matchesRecord = !savedModel || (savedModel.providerId === recordModel?.providerId && savedModel.modelId === recordModel?.modelId);
    return {
        model: savedModel ?? recordModel,
        variant: savedVariant !== undefined ? savedPick(savedVariant) : matchesRecord ? recordVariant(record) : undefined,
    };
};

export const usePinnedComposerSelection = ({ enabled, sessionId, directory }: {
    enabled: boolean;
    sessionId: string | null;
    directory: string | null;
}): BtwSelection | null => {
    const key = enabled ? sessionId : null;
    const record = useSession(key ?? undefined, directory ?? undefined);
    const savedModel = useSelectionStore((state) => (key ? state.sessionModelSelections.get(key) ?? null : null));
    const effort = useSelectionStore((state) => key ? state.getSessionModelEffort(key) : undefined);
    const provider = savedModel?.providerId ?? record?.model?.providerID;
    const id = savedModel?.modelId ?? record?.model?.id;
    const savedVariant = effort && effort.providerId === provider && effort.modelId === id ? effort.variant : undefined;
    const { model, variant } = resolvePinnedComposerSelection({ savedModel, savedVariant, record });
    const providerId = model?.providerId;
    const modelId = model?.modelId;
    return React.useMemo(() => {
        if (!key) return null;
        return {
            model: providerId && modelId ? { providerId, modelId } : null,
            variant,
        };
    }, [key, modelId, providerId, variant]);
};
