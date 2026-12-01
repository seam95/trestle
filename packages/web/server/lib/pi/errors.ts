import type { WsErrorCode } from '@pialo/contracts';

export class PiHostError extends Error {
  readonly code: WsErrorCode;

  constructor(code: WsErrorCode, message: string) {
    super(message);
    this.name = 'PiHostError';
    this.code = code;
  }
}

export function errorCodeOf(cause: unknown): WsErrorCode | undefined {
  return cause instanceof PiHostError ? cause.code : undefined;
}

export function errorMessageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
