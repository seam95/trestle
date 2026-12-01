import * as React from 'react';

import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';

export const QuietAction: React.FC<
    { label: string; icon?: IconName; onClick: () => void }
    & Pick<React.ComponentProps<'button'>, 'onPointerEnter' | 'onPointerLeave' | 'onPointerDown' | 'onFocus' | 'onBlur'>
> = ({ label, icon, onClick, onPointerDown, ...handlers }) => (
    <button
        {...handlers}
        type="button"
        className="inline-flex h-6 items-center gap-1.5 whitespace-nowrap typography-meta text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:text-foreground"
        onPointerDown={(event) => {
            onPointerDown?.(event);
            event.stopPropagation();
        }}
        onClick={(event) => {
            event.stopPropagation();
            onClick();
        }}
    >
        {icon ? <Icon name={icon} className="size-3.5 shrink-0" /> : null}
        {label}
    </button>
);
