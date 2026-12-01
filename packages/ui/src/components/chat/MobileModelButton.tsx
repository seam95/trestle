import React from 'react';
import { cn } from '@/lib/utils';
import { selectKnownCatalogModel, selectProvidersForDirectory, useConfigStore } from '@/stores/useConfigStore';
import { getModelDisplayName } from './mobileControlsUtils';
import { findCatalogModel } from '@/lib/pi/model';
import { ProviderLogo } from '@/components/ui/ProviderLogo';
import { useI18n } from '@/lib/i18n';
import { Icon } from '@/components/icon/Icon';
import { useModelMissingFromCatalog } from './agentAvailability';
import { useChatSessionSelection } from './chatColumnSession';

interface MobileModelButtonProps {
    onOpenModel: () => void;
    className?: string;
    model?: { providerId: string; modelId: string } | null;
}

export const MobileModelButton: React.FC<MobileModelButtonProps> = ({ onOpenModel, className, model }) => {
    const { t } = useI18n();
    const currentModelId = useConfigStore((state) => model === undefined ? state.currentModelId : model?.modelId);
    const currentProviderId = useConfigStore((state) => model === undefined ? state.currentProviderId : model?.providerId);
    const columnDirectory = useChatSessionSelection().directory ?? undefined;
    const directory = model === undefined ? undefined : columnDirectory;
    const providers = useConfigStore((state) => selectProvidersForDirectory(state, directory));
    const currentProvider = providers.find((provider) => provider.id === currentProviderId);
    const knownModel = useConfigStore((state) => findCatalogModel(currentProvider?.models, currentModelId ?? '')
        ?? selectKnownCatalogModel(state, currentProviderId ?? '', currentModelId ?? ''));
    const modelLabel = getModelDisplayName(knownModel ? { models: [knownModel] } : currentProvider, currentModelId, t('chat.modelControls.selectModel'));
    const modelUnavailable = useModelMissingFromCatalog(directory, currentProviderId, currentModelId);
    const unavailableText = modelUnavailable
        ? t('chat.modelControls.modelUnavailable', { model: modelLabel })
        : undefined;

    return (
        <button
            type="button"
            onClick={onOpenModel}
            onMouseDown={(event) => event.preventDefault()}
            onPointerDownCapture={(event) => {
                if (event.pointerType === 'touch') {
                    event.preventDefault();
                }
            }}
            className={cn(
                'inline-flex h-9 -my-[5px] min-h-0 min-w-0 items-stretch',
                'rounded-lg',
                'typography-micro font-medium text-foreground/80',
                'focus:outline-none hover:bg-[var(--interactive-hover)]',
                className
            )}
            title={unavailableText ?? modelLabel}
            aria-label={unavailableText}
        >
            <span className="flex h-full w-full min-w-0 items-center gap-1">
                {unavailableText ? (
                    <Icon name="error-warning" className="size-4 flex-shrink-0 text-[var(--status-warning)]" />
                ) : currentProviderId ? (
                    <ProviderLogo providerId={currentProviderId} className="size-4 flex-shrink-0" />
                ) : null}
                <span className="truncate">{modelLabel}</span>
            </span>
        </button>
    );
};
