import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type { SessionTodoItem, SessionTodosChangedPush, SessionTodoScope, SessionTodosSnapshot } from '@pialo/contracts';

import { activeTodosOf, deriveTodosFromBranch } from './branch.js';

export interface SessionTodoServiceOptions {
  requireSession: (scope: SessionTodoScope) => Promise<SessionTodoScope>;
  assertSessionAvailable?: (scope: SessionTodoScope) => void;
  readBranch: (scope: SessionTodoScope) => Promise<readonly SessionEntry[]>;
  onChanged?: (snapshot: SessionTodosChangedPush) => void;
}

export interface SessionTodoWriteResult {
  revision: number;
  oldTodos: SessionTodoItem[];
  newTodos: SessionTodoItem[];
  activeTodos: SessionTodoItem[];
}

export interface SessionTodoService {
  read(scope: SessionTodoScope): Promise<SessionTodosSnapshot>;
  write(scope: SessionTodoScope, todos: readonly SessionTodoItem[]): Promise<SessionTodoWriteResult>;
  syncFromBranch(scope: SessionTodoScope, branch: readonly SessionEntry[]): Promise<SessionTodosSnapshot>;
  deleteSession(sessionId: string): Promise<void>;
}

interface CachedTodos {
  revision: number;
  todos: SessionTodoItem[];
}

const sameTodos = (left: readonly SessionTodoItem[], right: readonly SessionTodoItem[]): boolean => JSON.stringify(left) === JSON.stringify(right);

const copyTodos = (todos: readonly SessionTodoItem[]): SessionTodoItem[] => todos.map((todo) => ({ ...todo }));

export const createSessionTodoService = (options: SessionTodoServiceOptions): SessionTodoService => {
  const caches = new Map<string, CachedTodos>();
  const queues = new Map<string, Promise<undefined>>();

  const enqueue = <T>(sessionId: string, task: () => Promise<T>): Promise<T> => {
    const previous = queues.get(sessionId) ?? Promise.resolve();
    const run = previous.then(task, task);
    const settled = run.then(() => undefined, () => undefined);
    queues.set(sessionId, settled);
    void settled.then(() => {
      if (queues.get(sessionId) === settled) queues.delete(sessionId);
    });
    return run;
  };

  const load = async (scope: SessionTodoScope): Promise<CachedTodos> => {
    const cached = caches.get(scope.sessionId);
    if (cached) return cached;
    const created: CachedTodos = { revision: 0, todos: activeTodosOf(deriveTodosFromBranch(await options.readBranch(scope))) };
    caches.set(scope.sessionId, created);
    return created;
  };

  const publish = (scope: SessionTodoScope, cached: CachedTodos): void => {
    try {
      options.onChanged?.({ directory: scope.directory, sessionId: scope.sessionId, revision: cached.revision, todos: copyTodos(activeTodosOf(cached.todos)) });
    } catch {
      void 0;
    }
  };

  const commit = async (scope: SessionTodoScope, todos: readonly SessionTodoItem[]): Promise<SessionTodoWriteResult> => {
    const resolved = await options.requireSession(scope);
    const current = await load(resolved);
    options.assertSessionAvailable?.(resolved);
    const oldTodos = copyTodos(current.todos);
    const newTodos = copyTodos(todos);
    if (sameTodos(oldTodos, newTodos)) return { revision: current.revision, oldTodos, newTodos, activeTodos: activeTodosOf(newTodos) };
    const committed: CachedTodos = { revision: current.revision + 1, todos: newTodos };
    caches.set(resolved.sessionId, committed);
    publish(resolved, committed);
    return { revision: committed.revision, oldTodos, newTodos, activeTodos: activeTodosOf(newTodos) };
  };

  return {
    read: (scope) => enqueue(scope.sessionId, async () => {
      const resolved = await options.requireSession(scope);
      const cached = await load(resolved);
      return { revision: cached.revision, todos: copyTodos(activeTodosOf(cached.todos)) };
    }),

    write: (scope, todos) => enqueue(scope.sessionId, () => commit(scope, todos)),

    syncFromBranch: (scope, branch) => enqueue(scope.sessionId, async () => {
      const resolved = await options.requireSession(scope);
      const current = caches.get(resolved.sessionId) ?? { revision: 0, todos: [] };
      options.assertSessionAvailable?.(resolved);
      const derived = activeTodosOf(deriveTodosFromBranch(branch));
      if (sameTodos(activeTodosOf(current.todos), derived)) {
        caches.set(resolved.sessionId, current);
        return { revision: current.revision, todos: copyTodos(activeTodosOf(current.todos)) };
      }
      const committed: CachedTodos = { revision: current.revision + 1, todos: derived };
      caches.set(resolved.sessionId, committed);
      publish(resolved, committed);
      return { revision: committed.revision, todos: copyTodos(activeTodosOf(committed.todos)) };
    }),

    deleteSession: (sessionId) => enqueue(sessionId, async () => {
      caches.delete(sessionId);
    }),
  };
};
