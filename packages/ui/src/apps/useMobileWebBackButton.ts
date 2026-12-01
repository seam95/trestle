import React from 'react';

import { hasOpenBackLayer, subscribeBackLayers } from '@/lib/mobileBackLayers';
import { isBackGuardEntry, pushBackGuard } from '@/lib/router/backGuard';

export const useMobileWebBackButton = (
  handleBack: () => boolean,
  shellLayerOpen: boolean,
): void => {
  const shellLayerOpenRef = React.useRef(shellLayerOpen);
  const onGuardRef = React.useRef(false);
  const retiringGuardRef = React.useRef(false);

  const reconcileGuard = React.useCallback(() => {
    if (retiringGuardRef.current) return;
    const onGuard = isBackGuardEntry();
    const layerOpen = shellLayerOpenRef.current || hasOpenBackLayer();
    onGuardRef.current = onGuard || layerOpen;
    if (layerOpen && !onGuard) {
      pushBackGuard();
    } else if (!layerOpen && onGuard) {
      retiringGuardRef.current = true;
      window.history.back();
    }
  }, []);

  React.useEffect(() => {
    shellLayerOpenRef.current = shellLayerOpen;
    reconcileGuard();
    return subscribeBackLayers(reconcileGuard);
  }, [reconcileGuard, shellLayerOpen]);

  React.useEffect(() => {
    const handlePopState = () => {
      const pressedBack = onGuardRef.current && !retiringGuardRef.current && !isBackGuardEntry();
      retiringGuardRef.current = false;
      if (pressedBack && !handleBack()) {
        onGuardRef.current = false;
        return;
      }
      reconcileGuard();
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [handleBack, reconcileGuard]);
};
