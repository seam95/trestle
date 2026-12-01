import { isString } from '../shared/object-guards.js';

export interface ReplayLoad {
  [method: string]: { pending: number; settled: number; abandoned: number };
}

export class RequestReplayConflictError extends Error {
  constructor(id: string) {
    super(`request id "${id}" was reused with a different payload`);
    this.name = 'RequestReplayConflictError';
  }
}

export class RequestReplayUnretainedError extends Error {
  constructor(id: string) {
    super(`the result for request id "${id}" is no longer retained`);
    this.name = 'RequestReplayUnretainedError';
  }
}

export class RequestReplayOverflowError extends Error {
  readonly load: ReplayLoad | null;

  constructor(load: ReplayLoad | null) {
    super('replay namespace is full: unacknowledged results must be read first');
    this.name = 'RequestReplayOverflowError';
    this.load = load;
  }
}

interface ReplayEntry<Value> {
  readonly fingerprint: string;
  readonly label: string;
  result: Promise<Value> | null;
  settled: boolean;
  abandoned: boolean;
  weight: number;
}

interface ClientNamespace<Value> {
  readonly requests: Map<string, ReplayEntry<Value>>;
  weight: number;
  abandoned: number;
  overflowing: boolean;
}

export interface ReplayCacheOptions {
  maxRequestsPerClient?: number;
  maxTrackedPerClient?: number;
  maxWeightPerClient?: number;
  maxWeightTotal?: number;
  maxClients?: number;
}

const DEFAULT_REQUESTS_PER_CLIENT = 512;
const DEFAULT_TRACKED_PER_CLIENT = 2048;
const DEFAULT_WEIGHT_PER_CLIENT = 16 * 1024 * 1024;
const DEFAULT_WEIGHT_TOTAL = 64 * 1024 * 1024;
const DEFAULT_CLIENTS = 256;

function replayLoad<Value>(
  entries: Iterable<ReplayEntry<Value>>,
): ReplayLoad {
  const load: ReplayLoad = {};
  for (const entry of entries) {
    const counts = load[entry.label] ?? { pending: 0, settled: 0, abandoned: 0 };
    if (entry.abandoned) counts.abandoned += 1;
    else if (entry.settled) counts.settled += 1;
    else counts.pending += 1;
    load[entry.label] = counts;
  }
  return load;
}

export function heaviestReplayMethod(load: ReplayLoad): string | undefined {
  const occupancy = (counts: ReplayLoad[string]) =>
    counts.pending + counts.settled + counts.abandoned;
  return Object.entries(load).sort(
    ([nameA, a], [nameB, b]) =>
      occupancy(b) - occupancy(a) || b.pending - a.pending || nameA.localeCompare(nameB),
  )[0]?.[0];
}

export class RequestReplayCache<Value> {
  private readonly clients = new Map<string, ClientNamespace<Value>>();
  private readonly maxRequestsPerClient: number;
  private readonly maxTrackedPerClient: number;
  private readonly maxWeightPerClient: number;
  private readonly maxWeightTotal: number;
  private readonly maxClients: number;
  private readonly liveLowWater: number;
  private readonly trackedLowWater: number;
  private weightTotal = 0;

  constructor(options: ReplayCacheOptions = {}) {
    this.maxRequestsPerClient = options.maxRequestsPerClient ?? DEFAULT_REQUESTS_PER_CLIENT;
    this.maxTrackedPerClient = options.maxTrackedPerClient ?? DEFAULT_TRACKED_PER_CLIENT;
    this.maxWeightPerClient = options.maxWeightPerClient ?? DEFAULT_WEIGHT_PER_CLIENT;
    this.maxWeightTotal = options.maxWeightTotal ?? DEFAULT_WEIGHT_TOTAL;
    this.maxClients = options.maxClients ?? DEFAULT_CLIENTS;
    this.liveLowWater = Math.floor(this.maxRequestsPerClient * 0.9);
    this.trackedLowWater = Math.floor(this.maxTrackedPerClient * 0.9);
  }

  get clientCount(): number {
    return this.clients.size;
  }

  get weight(): number {
    return this.weightTotal;
  }

  run(
    clientKey: string,
    requestId: string,
    fingerprint: string,
    execute: () => Promise<Value> | Value,
    label = 'unknown method',
    requireExisting = false,
  ): Promise<Value> {
    const namespace = requireExisting ? this.clients.get(clientKey) : this.namespaceFor(clientKey);
    if (!namespace) throw new RequestReplayUnretainedError(requestId);
    const requests = namespace.requests;
    const existing = requests.get(requestId);
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new RequestReplayConflictError(requestId);
      if (existing.result === null) throw new RequestReplayUnretainedError(requestId);
      return existing.result;
    }
    if (requireExisting) throw new RequestReplayUnretainedError(requestId);
    const live = requests.size - namespace.abandoned;
    if (live >= this.maxRequestsPerClient || requests.size >= this.maxTrackedPerClient) {
      const load = namespace.overflowing ? null : replayLoad(requests.values());
      namespace.overflowing = true;
      throw new RequestReplayOverflowError(load);
    }
    if (live < this.liveLowWater && requests.size < this.trackedLowWater) {
      namespace.overflowing = false;
    }
    const result = Promise.resolve().then(execute);
    const entry: ReplayEntry<Value> = {
      fingerprint,
      label,
      result,
      settled: false,
      abandoned: false,
      weight: 0,
    };
    requests.set(requestId, entry);
    result.then(
      (value) => this.markSettled(clientKey, namespace, requestId, entry, this.resultWeight(value)),
      () => this.markSettled(clientKey, namespace, requestId, entry, 1),
    );
    return result;
  }

  acknowledge(clientKey: string, requestIds: readonly string[]): string[] {
    const namespace = this.clients.get(clientKey);
    if (!namespace) return [];
    const abandoned: string[] = [];
    for (const id of requestIds) this.release(namespace, id, abandoned);
    return abandoned;
  }

  retain(clientKey: string, unresolvedIds: readonly string[]): string[] {
    const namespace = this.clients.get(clientKey);
    if (!namespace) return [];
    const keep = new Set(unresolvedIds);
    const abandoned: string[] = [];
    for (const id of namespace.requests.keys()) {
      if (!keep.has(id)) this.release(namespace, id, abandoned);
    }
    return abandoned;
  }

  clearClient(clientKey: string): boolean {
    const namespace = this.clients.get(clientKey);
    if (!namespace) return true;
    for (const entry of namespace.requests.values()) {
      if (!entry.settled) return false;
    }
    for (const entry of namespace.requests.values()) this.weightTotal -= entry.weight;
    this.clients.delete(clientKey);
    return true;
  }

  clear(): void {
    this.clients.clear();
    this.weightTotal = 0;
  }

  private namespaceFor(clientKey: string): ClientNamespace<Value> {
    const existing = this.clients.get(clientKey);
    if (existing) return existing;
    if (this.clients.size >= this.maxClients) {
      this.evictIdleClient();
      if (this.clients.size >= this.maxClients) {
        throw new RequestReplayOverflowError(null);
      }
    }
    const created: ClientNamespace<Value> = {
      requests: new Map(),
      weight: 0,
      abandoned: 0,
      overflowing: false,
    };
    this.clients.set(clientKey, created);
    return created;
  }

  private evictIdleClient(): void {
    for (const [clientKey, namespace] of this.clients) {
      let idle = true;
      for (const entry of namespace.requests.values()) {
        if (!entry.settled && !entry.abandoned) {
          idle = false;
          break;
        }
      }
      if (idle) {
        this.weightTotal -= namespace.weight;
        this.clients.delete(clientKey);
        return;
      }
    }
  }

  private release(namespace: ClientNamespace<Value>, requestId: string, abandoned: string[]): void {
    const entry = namespace.requests.get(requestId);
    if (!entry) return;
    if (entry.settled) {
      namespace.requests.delete(requestId);
      namespace.weight -= entry.weight;
      this.weightTotal -= entry.weight;
    } else if (!entry.abandoned) {
      entry.abandoned = true;
      namespace.abandoned += 1;
      abandoned.push(entry.label);
    }
  }

  private markSettled(
    clientKey: string,
    namespace: ClientNamespace<Value>,
    requestId: string,
    entry: ReplayEntry<Value>,
    weight: number,
  ): void {
    if (this.clients.get(clientKey) !== namespace) return;
    entry.settled = true;
    if (entry.abandoned) {
      namespace.requests.delete(requestId);
      namespace.abandoned -= 1;
      return;
    }
    if (namespace.weight + weight > this.maxWeightPerClient) {
      entry.result = null;
      return;
    }
    if (!this.makeRoom(weight)) {
      entry.result = null;
      return;
    }
    entry.weight = weight;
    namespace.weight += weight;
    this.weightTotal += weight;
  }

  private makeRoom(weight: number): boolean {
    if (this.weightTotal + weight <= this.maxWeightTotal) return true;
    for (const namespace of this.clients.values()) {
      for (const entry of namespace.requests.values()) {
        if (!entry.settled || entry.abandoned || entry.weight === 0) continue;
        namespace.weight -= entry.weight;
        this.weightTotal -= entry.weight;
        entry.weight = 0;
        entry.result = null;
        if (this.weightTotal + weight <= this.maxWeightTotal) return true;
      }
    }
    return this.weightTotal + weight <= this.maxWeightTotal;
  }

  private resultWeight(value: Value): number {
    return isString(value) ? value.length : 1;
  }
}
