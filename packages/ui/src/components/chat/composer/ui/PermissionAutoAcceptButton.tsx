
import React from 'react';

import { Icon } from '@/components/icon/Icon';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { MobileOverlayPanel } from '@/components/ui/MobileOverlayPanel';
import { MobileSheetRow } from '@/components/ui/MobileSheetList';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/lib/i18n';
import { useWidthMorph } from '@/lib/motion/useSizeMorph';
import { cn } from '@/lib/utils';
import type { PermissionMode } from '@/stores/utils/permissionAutoAccept';
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { useUIStore } from '@/stores/useUIStore';

type PermissionAutoAcceptButtonProps = {
    triggerClassName: string;
    isMobile: boolean;
    isInteractive: boolean;
    permissionMode: PermissionMode;
    onSelectPermissionMode: (mode: PermissionMode) => void;
};

const MODE_LABEL_KEY = {
    ask: 'settings.sessions.permissions.mode.ask',
    safety: 'settings.sessions.permissions.mode.safety',
    auto: 'settings.sessions.permissions.mode.auto',
} as const;

const MODE_TRIGGER_TONE = {
    ask: 'tr-title-rest hover:text-foreground data-[popup-open]:text-foreground',
    safety: 'text-[var(--status-success-text)]',
    auto: 'text-[var(--status-info-text)]',
} as const satisfies Record<PermissionMode, string>;

const MODE_OPTIONS = ['ask', 'auto'] as const;

export const PermissionAutoAcceptButton = React.memo(function PermissionAutoAcceptButton(props: PermissionAutoAcceptButtonProps) {
    const { t } = useI18n();
    const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
    const [open, setOpen] = React.useState(false);
    const triggerRef = React.useRef<HTMLButtonElement | null>(null);
    useWidthMorph(triggerRef);
    const {
        triggerClassName,
        isMobile,
        isInteractive,
        permissionMode,
        onSelectPermissionMode,
    } = props;

    const label = permissionMode === 'safety'
        ? t('chat.chatInput.permissionMode.safety')
        : permissionMode === 'auto'
            ? t('chat.chatInput.permissionMode.auto')
            : t('chat.chatInput.permissionMode.ask');
    const selectedLabel = t(MODE_LABEL_KEY[permissionMode]);
    const isDefaultMode = permissionMode === 'ask';

    const triggerClasses = cn(
        triggerClassName,
        MODE_TRIGGER_TONE[permissionMode],
        open && 'bg-interactive-hover',
        open && isDefaultMode && 'text-foreground',
        !isInteractive && 'opacity-30',
    );

    const triggerContents = (
        <>
            <span className="truncate">{selectedLabel}</span>
            <Icon
                name="arrow-down-s"
                className={cn(
                    'size-3.5 shrink-0 transition-transform duration-150',
                    isDefaultMode
                        ? 'text-muted-foreground group-hover:text-foreground group-data-[popup-open]:text-foreground'
                        : 'opacity-75',
                    open && '[transform:rotate(180deg)]',
                )}
            />
        </>
    );

    const choose = React.useCallback((mode: PermissionMode) => {
        onSelectPermissionMode(mode);
        setOpen(false);
    }, [onSelectPermissionMode]);

    if (isMobile) {
        return (
            <>
                <button
                    ref={triggerRef}
                    type="button"
                    data-composer-text-trigger=""
                    className={triggerClasses}
                    aria-label={label}
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    onClick={() => setOpen(true)}
                    onPointerDownCapture={(event) => {
                        if (event.pointerType === 'touch') {
                            event.preventDefault();
                            event.stopPropagation();
                        }
                    }}
                    title={label}
                >
                    {triggerContents}
                </button>
                <MobileOverlayPanel
                    open={open}
                    onClose={() => setOpen(false)}
                    title={t('settings.sessions.permissions.defaultMode')}
                >
                    <div className="flex flex-col gap-0.5">
                        {MODE_OPTIONS.map((mode) => (
                            <MobileSheetRow
                                key={mode}
                                selected={mode === permissionMode}
                                onClick={() => choose(mode)}
                            >
                                {t(MODE_LABEL_KEY[mode])}
                            </MobileSheetRow>
                        ))}
                    </div>
                </MobileOverlayPanel>
            </>
        );
    }

    const trigger = (
        <DropdownMenuTrigger asChild>
            <button
                ref={triggerRef}
                type="button"
                data-composer-text-trigger=""
                className={triggerClasses}
                aria-label={label}
            >
                {triggerContents}
            </button>
        </DropdownMenuTrigger>
    );

    return (
        <DropdownMenu open={open} onOpenChange={setOpen}>
            <Tooltip disabled={open}>
                <TooltipTrigger asChild>
                    {trigger}
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={8}>
                    <TooltipLabelWithShortcut label={label} shortcut={formatShortcutForDisplay(getEffectiveShortcutCombo('toggle_permission_auto_accept', shortcutOverrides), '')} />
                </TooltipContent>
            </Tooltip>
            <DropdownMenuContent side="top" align="start" sideOffset={6} className="min-w-32">
                <DropdownMenuRadioGroup
                    className="flex flex-col gap-0.5"
                    value={permissionMode}
                    onValueChange={(value) => {
                        if (value === 'ask' || value === 'auto') {
                            choose(value);
                        }
                    }}
                >
                    {MODE_OPTIONS.map((mode) => (
                        <DropdownMenuRadioItem
                            key={mode}
                            value={mode}
                            className="typography-meta py-1.5 ps-2.5 pe-8 data-[checked]:bg-interactive-selection data-[checked]:text-interactive-selection-foreground"
                        >
                            {t(MODE_LABEL_KEY[mode])}
                        </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
            </DropdownMenuContent>
        </DropdownMenu>
    );
});
