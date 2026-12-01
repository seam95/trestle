import * as React from 'react';

import { Icon } from '@/components/icon/Icon';
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useI18n } from '@/lib/i18n';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { useUIStore } from '@/stores/useUIStore';

export const HeaderSearchButton: React.FC<{ className: string }> = ({ className }) => {
  const { t } = useI18n();
  const setCommandPaletteOpen = useUIStore((state) => state.setCommandPaletteOpen);
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={t('search.omni.result.openSearchAria')}
          onClick={() => setCommandPaletteOpen(true)}
          className={className}
        >
          <Icon name="search" className="h-4 w-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        <TooltipLabelWithShortcut
          label={t('search.omni.result.openSearch')}
          shortcut={formatShortcutForDisplay(getEffectiveShortcutCombo('open_command_palette', shortcutOverrides), '')}
        />
      </TooltipContent>
    </Tooltip>
  );
};
