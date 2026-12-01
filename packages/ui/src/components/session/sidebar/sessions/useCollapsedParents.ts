import React from 'react';
import { z } from 'zod';
import { toggleCollapsedParentKey } from '../utils';

export const SESSION_COLLAPSED_STORAGE_KEY = 'pialo.sessions.collapsedParents.v1';

const collapsedParentsSchema = z.array(z.string());

const readCollapsedParents = (): Set<string> => {
  try {
    const raw = globalThis.localStorage.getItem(SESSION_COLLAPSED_STORAGE_KEY);
    if (raw === null) return new Set();
    const parsed = collapsedParentsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? new Set(parsed.data) : new Set();
  } catch {
    return new Set();
  }
};

export const useCollapsedParents = () => {
  const [collapsedParents, setCollapsedParents] = React.useState(readCollapsedParents);
  const collapsedParentsRef = React.useRef(collapsedParents);
  collapsedParentsRef.current = collapsedParents;

  const toggleParent = React.useCallback((key: string) => {
    const next = toggleCollapsedParentKey(collapsedParentsRef.current, key);
    collapsedParentsRef.current = next;
    setCollapsedParents(next);
    try {
      globalThis.localStorage.setItem(SESSION_COLLAPSED_STORAGE_KEY, JSON.stringify([...next]));
    } catch {
      // The mounted list keeps the user's change; a remount rereads durable storage.
    }
  }, []);

  return { collapsedParents, toggleParent };
};
