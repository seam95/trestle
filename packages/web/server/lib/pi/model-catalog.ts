import type { PiHost } from './server-wiring.js';

export const readPiModelCatalog = async (getHost: () => PiHost | null) => {
  const host = getHost();
  if (!host) return [];
  const generation = await host.generation.getGeneration();
  return generation.runtime.getAvailableSnapshot().map((model) => ({
    providerID: model.provider,
    modelID: model.id,
  }));
};
