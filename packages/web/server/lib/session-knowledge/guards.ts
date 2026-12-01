export const isNonEmptyString = (value: unknown): value is string => (
  typeof value === 'string' && value.trim().length > 0
);

export const hasMessage = (value: unknown): value is { message: unknown } => (
  value !== null && value !== undefined && 'message' in Object(value)
);
