const MAX_RECORDED_FAILURES = 200;

const failures = new Map<string, Error>();

export const recordSessionActionFailure = (sessionId: string, error: Error): void => {
  failures.delete(sessionId);
  failures.set(sessionId, error);
  while (failures.size > MAX_RECORDED_FAILURES) {
    const oldest = failures.keys().next().value;
    if (oldest === undefined) break;
    failures.delete(oldest);
  }
};

export const takeSessionActionFailure = (sessionIds: readonly string[]): Error | null => {
  let found: Error | null = null;
  for (const id of sessionIds) {
    const error = failures.get(id);
    if (error && !found) found = error;
    failures.delete(id);
  }
  return found;
};

export interface PartitionedSessionActionFailures {
  matched: string[];
  remaining: string[];
}

export const partitionSessionActionFailures = (
  sessionIds: readonly string[],
  predicate: (error: Error) => boolean,
): PartitionedSessionActionFailures => {
  const matched: string[] = [];
  const remaining: string[] = [];
  for (const id of sessionIds) {
    const error = failures.get(id);
    if (error && predicate(error)) {
      failures.delete(id);
      matched.push(id);
    } else {
      remaining.push(id);
    }
  }
  return { matched, remaining };
};

export const resetSessionActionFailures = (): void => {
  failures.clear();
};
