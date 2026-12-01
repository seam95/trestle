import type { HostedSurface } from '@/lib/runtimeSurface';

declare global {
  interface Window {
    __PIALO_SURFACE__?: HostedSurface;
  }
}
