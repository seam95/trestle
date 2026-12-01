import React from 'react';
import { isRightToLeft } from '@/lib/i18n';

export function useStreamingSummaryScroll(summaryLine: string) {
    const viewportRef = React.useRef<HTMLSpanElement | null>(null);
    const [overflows, setOverflows] = React.useState(false);

    React.useEffect(() => {
        const viewport = viewportRef.current;
        if (!viewport || !summaryLine) {
            setOverflows(false);
            return;
        }
        const sync = () => {
            const maxScroll = viewport.scrollWidth - viewport.clientWidth;
            const nextOverflows = maxScroll > 1;
            setOverflows((prev) => (prev === nextOverflows ? prev : nextOverflows));
            if (nextOverflows) {
                viewport.scrollLeft = isRightToLeft(viewport) ? -maxScroll : maxScroll;
            }
        };
        sync();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(sync);
        observer.observe(viewport);
        return () => observer.disconnect();
    }, [summaryLine]);

    return { viewportRef, overflows };
}
