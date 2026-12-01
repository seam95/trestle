import { createConfiguredWebAPIs } from './runtimeConfig';
import type { RuntimeAPIs } from '@pialo/ui/lib/api/types';
import '@pialo/ui/index.css';
import '@pialo/ui/styles/fonts';
import '@pialo/ui/styles/katex-css';
import { importWithChunkRecovery } from '@pialo/ui/lib/chunkLoadRecovery';

declare global {
  interface Window {
    __PIALO_RUNTIME_APIS__?: RuntimeAPIs;
  }
}

window.__PIALO_RUNTIME_APIS__ = createConfiguredWebAPIs();


void importWithChunkRecovery(() => import('@pialo/ui/apps/renderMobileApp'))
  .then(({ renderMobileApp }) => {
    renderMobileApp(window.__PIALO_RUNTIME_APIS__ ?? createConfiguredWebAPIs());
  });
