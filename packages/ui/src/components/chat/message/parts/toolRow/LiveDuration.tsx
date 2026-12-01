import React from 'react';
import { useDurationTickerNow } from '@/hooks/useDurationTicker';

const formatDuration = (start: number, end?: number, now: number = Date.now()): string | null => {
    const elapsedMs = Math.max(0, (end ?? now) - start);
    if (elapsedMs < 1000) return null;
    if (elapsedMs >= 60_000) {
        const totalSeconds = Math.floor(elapsedMs / 1000);
        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;
        return `${minutes}m ${seconds}s`;
    }
    if (end === undefined) {
        return `${Math.floor(elapsedMs / 1000)}s`;
    }
    return `${(elapsedMs / 1000).toFixed(1)}s`;
};

export const LiveDuration: React.FC<{
    start: number;
    end?: number;
    active: boolean;
    className?: string;
}> = ({ start, end, active, className }) => {
    const now = useDurationTickerNow(active);
    const formatted = formatDuration(start, end, now);
    if (formatted === null) return null;
    return <span dir="ltr" className={className}>{formatted}</span>;
};
