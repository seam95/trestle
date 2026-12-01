import { isDesktopShell } from '@/lib/desktop';

export const isLinuxPlatform = (): boolean => navigator.platform.toLowerCase().startsWith('linux');

export const isCapacitorApp = (): boolean => false;

export const canKeepScreenAwake = (): boolean => false;

export const isIPadApp = (): boolean => false;

export const isIPadDevice = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const userAgent = navigator.userAgent || '';
  const maxTouchPoints = navigator.maxTouchPoints ?? 0;
  return /iPad/i.test(userAgent)
    || (/Macintosh|MacIntel/i.test(userAgent) && maxTouchPoints > 1);
};

type ClientPlatform = 'desktop' | 'web';

export const getClientPlatform = (): ClientPlatform => {
  if (isDesktopShell()) return 'desktop';
  return 'web';
};
