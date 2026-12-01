import type { ConfigRuntimeContext } from './runtime';

export const _inFlightProviders = new Map<string, Promise<void>>();

export const getConfigLoadKey = (context: ConfigRuntimeContext, directoryKey: string): string => (
    JSON.stringify([context.generation, context.runtimeKey, directoryKey])
);
