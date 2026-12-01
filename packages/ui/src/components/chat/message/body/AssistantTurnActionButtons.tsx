import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Icon } from '@/components/icon/Icon';

import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { AssistantCopyButton } from './AssistantCopyButton';
import type { FooterSheetAction } from './useFooterSheetActions';

export const AssistantTurnActionButtons = ({
    onCopyFooter,
    onForkFromHere,
    hasCopyableText,
    isTouchContext,
    isFooterTTSPlaying,
    stopFooterTTS,
    turnId: _turnId,
    onToggleContextPin,
    contextPinned,
    contextPinPending,
    footerMenuActions,
}: {
    onCopyFooter: (() => void | boolean | Promise<void | boolean>) | undefined;
    onForkFromHere?: () => void;
    hasCopyableText: boolean;
    isTouchContext: boolean;
    isFooterTTSPlaying: boolean;
    stopFooterTTS: () => void;
    turnId: string | undefined;
    onToggleContextPin: (() => void) | undefined;
    contextPinned: boolean | undefined;
    contextPinPending: boolean | undefined;
    footerMenuActions: FooterSheetAction[];
}) => {
    const { t } = useI18n();
    return (
        <>
            {onCopyFooter ? (
                <AssistantCopyButton hasCopyableText={hasCopyableText} isTouchContext={isTouchContext} onCopyMessage={onCopyFooter} />
            ) : null}
            {onForkFromHere ? (
                <Tooltip>
                    <TooltipTrigger asChild>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 text-muted-foreground bg-transparent hover:text-foreground hover:!bg-transparent active:!bg-transparent focus-visible:!bg-transparent focus-visible:ring-2 focus-visible:ring-ring"
                            aria-label={t('chat.messageBody.actions.forkAria')}
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={(event) => { event.stopPropagation(); onForkFromHere(); }}
                        >
                            <Icon name="fork" className="h-3 w-3" />
                        </Button>
                    </TooltipTrigger>
                    <TooltipContent sideOffset={6}>{t('chat.messageBody.actions.fork')}</TooltipContent>
                </Tooltip>
            ) : null}
            {isFooterTTSPlaying ? (
                <Tooltip>
                    <TooltipTrigger asChild>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 text-[var(--primary-text)] bg-transparent hover:!bg-transparent active:!bg-transparent focus-visible:!bg-transparent focus-visible:ring-2 focus-visible:ring-ring"
                            aria-label={t('chat.messageBody.tts.stopSpeaking')}
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={(event) => { event.stopPropagation(); stopFooterTTS(); }}
                        >
                            <Icon name="volume-up" className="h-3 w-3 text-[var(--primary-text)]" />
                        </Button>
                    </TooltipTrigger>
                    <TooltipContent sideOffset={6}>{t('chat.messageBody.tts.stopSpeaking')}</TooltipContent>
                </Tooltip>
            ) : null}
            {onToggleContextPin && hasCopyableText ? (
                <Tooltip>
                    <TooltipTrigger asChild>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className={cn(
                                'h-6 w-6 bg-transparent hover:text-foreground hover:!bg-transparent active:!bg-transparent focus-visible:!bg-transparent focus-visible:ring-2 focus-visible:ring-ring',
                                contextPinned ? 'text-[color:var(--status-info)]' : 'text-muted-foreground',
                            )}
                            disabled={contextPinPending}
                            aria-pressed={contextPinned}
                            aria-label={t(contextPinned ? 'chat.messageBody.actions.unpinContext' : 'chat.messageBody.actions.pinContext')}
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={(event) => { event.stopPropagation(); onToggleContextPin(); }}
                        >
                            <Icon name={contextPinned ? 'pushpin-2-fill' : 'pushpin-2'} className="h-3 w-3" />
                        </Button>
                    </TooltipTrigger>
                    <TooltipContent sideOffset={6}>{t(contextPinned ? 'chat.messageBody.actions.unpinContext' : 'chat.messageBody.actions.pinContext')}</TooltipContent>
                </Tooltip>
            ) : null}
            {footerMenuActions.length > 0 ? (
                <DropdownMenu>
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <DropdownMenuTrigger asChild>
                                <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    className="h-6 w-6 text-muted-foreground bg-transparent hover:text-foreground hover:!bg-transparent active:!bg-transparent focus-visible:!bg-transparent focus-visible:ring-2 focus-visible:ring-ring"
                                    aria-label={t('chat.messageBody.actions.moreActions')}
                                    onPointerDown={(event) => event.stopPropagation()}
                                >
                                    <Icon name="more" className="h-3 w-3" />
                                </Button>
                            </DropdownMenuTrigger>
                        </TooltipTrigger>
                        <TooltipContent sideOffset={6}>{t('chat.messageBody.actions.moreActions')}</TooltipContent>
                    </Tooltip>
                    <DropdownMenuContent align="end" onPointerDown={(event) => event.stopPropagation()}>
                        {footerMenuActions.map((action) => (
                            <DropdownMenuItem
                                key={action.id}
                                className="typography-meta"
                                disabled={action.disabled}
                                onSelect={() => action.onSelect()}
                            >
                                <span className="flex size-4 shrink-0 items-center justify-center">{action.icon}</span>
                                {action.label}
                            </DropdownMenuItem>
                        ))}
                    </DropdownMenuContent>
                </DropdownMenu>
            ) : null}
        </>
    );
};
