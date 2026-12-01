import React from 'react';

import type { SessionTodoScope } from '@pialo/contracts';

import { useSessionTodosStore } from '@/stores/useSessionTodosStore';

export const useObserveSessionTodos = (scope: SessionTodoScope | null): void => {
  const observe = useSessionTodosStore((state) => state.observe);
  React.useEffect(() => {
    if (!scope) return;
    return observe(scope);
  }, [observe, scope]);
};
