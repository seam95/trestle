import React from 'react';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { toast } from '@/components/ui';
import { useI18n } from '@/lib/i18n';

import { promoteBtwTab } from './promoteBtwTab';
import { useBtwPanelState } from './useBtwPanelState';

export const BtwTabPromoteAction: React.FC<{ label: string; promoting: boolean; onPromote: () => void }> = ({ label, promoting, onPromote }) => (
    <Tooltip>
        <TooltipTrigger asChild>
            <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onPromote}
                disabled={promoting}
                className="h-7 w-7 p-0"
                aria-label={label}
            >
                {promoting
                    ? <Icon name="loader-4" className="h-3.5 w-3.5 animate-spin" />
                    : <Icon name="chat-check" className="h-3.5 w-3.5" />}
            </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>{label}</TooltipContent>
    </Tooltip>
);

const PromoteAction: React.FC<{ parentSessionId: string; btwSessionId: string; directory: string }> = ({ parentSessionId, btwSessionId, directory }) => {
    const { t } = useI18n();
    const panel = useBtwPanelState(parentSessionId, directory);
    const handlePromote = React.useCallback(() => {
        void promoteBtwTab({ parentSessionId, btwSessionId, directory }).catch(() => {
            toast.error(t('chat.btw.toast.promoteFailed'));
        });
    }, [btwSessionId, directory, parentSessionId, t]);

    return <BtwTabPromoteAction label={t('chat.btw.promoteAria')} promoting={panel.promoting} onPromote={handlePromote} />;
};

PromoteAction.displayName = 'PromoteAction';

export const BtwTabPromoteButton: React.FC<{ parentSessionId: string; directory: string | null }> = ({ parentSessionId, directory }) => {
    const panel = useBtwPanelState(parentSessionId, directory ?? undefined);
    if (!directory || !panel.btwSessionId) return null;
    return <PromoteAction key={panel.btwSessionId} parentSessionId={parentSessionId} btwSessionId={panel.btwSessionId} directory={directory} />;
};
