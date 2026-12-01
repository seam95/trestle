import React from 'react';

import { useUIStore } from '@/stores/useUIStore';

export const useStopAfterUserMessage = (): React.MutableRefObject<boolean> => {
    const activityRenderMode = useUIStore((state) => state.activityRenderMode);
    const stops = activityRenderMode === 'compact';
    const ref = React.useRef(stops);
    ref.current = stops;
    return ref;
};
