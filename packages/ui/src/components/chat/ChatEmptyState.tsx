import React from 'react';
import { PialoLogo } from '@/components/ui/PialoLogo';
import { useThemeSystem } from '@/contexts/useThemeSystem';
import { useGlobalSyncStore } from '@/sync/global-sync-store';
import { useI18n } from '@/lib/i18n';

const ChatEmptyState: React.FC = () => {
    const { t } = useI18n();
    const { currentTheme } = useThemeSystem();
    const initError = useGlobalSyncStore((s) => s.error);

    const textColor = currentTheme?.colors?.surface?.mutedForeground || 'var(--muted-foreground)';

    return (
        <div className="flex flex-col items-center justify-center min-h-full w-full gap-4 px-6">
            <PialoLogo width={44} height={44} className="opacity-85" />
            {initError ? (
                <div className="flex flex-col items-center gap-2 max-w-md text-center px-4">
                    <span className="typography-ui-header font-medium text-destructive">{t('chat.emptyState.hostUnreachable')}</span>
                    <span className="typography-meta" style={{ color: textColor }}>
                        {initError.message}
                    </span>
                </div>
            ) : (
                <span className="typography-greeting text-[1.5rem] text-foreground">{t('chat.emptyState.startNewChat')}</span>
            )}
        </div>
    );
};

export default React.memo(ChatEmptyState);
