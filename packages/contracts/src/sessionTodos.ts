export const SESSION_TODO_STATUSES = ["pending", "in_progress", "completed"] as const;
export type SessionTodoStatus = (typeof SESSION_TODO_STATUSES)[number];

export interface SessionTodoItem {
  content: string;
  status: SessionTodoStatus;
  activeForm: string;
}

export interface SessionTodoScope {
  directory: string;
  sessionId: string;
}

export interface SessionTodosSnapshot {
  revision: number;
  todos: SessionTodoItem[];
}

export type SessionTodosChangedPush = SessionTodoScope & SessionTodosSnapshot;
