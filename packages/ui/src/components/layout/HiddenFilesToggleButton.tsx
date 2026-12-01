import React from 'react';

import { ToolbarTooltipButton } from '@/components/ui/action-toolbar';
import { useI18n } from '@/lib/i18n';
import { setDirectoryShowHidden, useDirectoryShowHidden } from '@/lib/directoryShowHidden';

export const HiddenFilesToggleButton: React.FC<{ className?: string; iconClassName?: string }> = ({ className, iconClassName }) => {
    const { t } = useI18n();
    const showHidden = useDirectoryShowHidden();
    return (
        <ToolbarTooltipButton
            label={t('settings.pialo.visual.field.showDotfiles')}
            icon="eye"
            pressed={showHidden}
            className={className}
            iconClassName={iconClassName}
            onClick={() => setDirectoryShowHidden(!showHidden)}
        />
    );
};
