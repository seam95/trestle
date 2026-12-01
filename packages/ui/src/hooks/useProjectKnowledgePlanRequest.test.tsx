import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import React, { act } from 'react';
import { Window } from 'happy-dom';

const dom = new Window();
const descriptors = new Map<string, PropertyDescriptor | undefined>();
for (const [name, value] of Object.entries({
  window: dom,
  document: dom.document,
  HTMLElement: dom.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

const { useUIStore } = await import('@/stores/useUIStore');
const { createRoot } = await import('react-dom/client');
const { useProjectKnowledgePlanRequest } = await import('./useProjectKnowledgePlanRequest');

const store = useUIStore;

const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);
const opened: string[] = [];

function Probe({ projectContextId, canOpen = true }: { projectContextId: string | null; canOpen?: boolean }) {
  useProjectKnowledgePlanRequest({ projectContextId, canOpen, onOpen: (planId) => { opened.push(planId); } });
  return null;
}

beforeEach(async () => {
  await act(async () => {
    store.setState({ projectKnowledgePlanRequest: null });
  });
  opened.length = 0;
});

afterEach(async () => {
  await act(async () => root.render(null));
});

afterAll(async () => {
  await act(async () => root.unmount());
  host.remove();
  for (const [name, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

test('opens the plan a request names for this project and clears the request', async () => {
  await act(async () => root.render(<Probe projectContextId="project-1" />));
  await act(async () => store.setState({ projectKnowledgePlanRequest: { projectContextId: 'project-1', planId: 'p1' } }));

  expect(opened).toEqual(['p1']);
  expect(store.getState().projectKnowledgePlanRequest).toBeNull();
});

test('leaves a request for another project alone', async () => {
  await act(async () => root.render(<Probe projectContextId="project-1" />));
  await act(async () => store.setState({ projectKnowledgePlanRequest: { projectContextId: 'project-2', planId: 'p9' } }));

  expect(opened).toEqual([]);
  expect(store.getState().projectKnowledgePlanRequest).toEqual({ projectContextId: 'project-2', planId: 'p9' });
});

test('opens a request that was already waiting when the panel mounts', async () => {
  await act(async () => store.setState({ projectKnowledgePlanRequest: { projectContextId: 'project-1', planId: 'p2' } }));

  await act(async () => root.render(<Probe projectContextId="project-1" />));

  expect(opened).toEqual(['p2']);
  expect(store.getState().projectKnowledgePlanRequest).toBeNull();
});

test('keeps the request while the panel cannot open the plan yet, and opens it once it can', async () => {
  await act(async () => root.render(<Probe projectContextId="project-1" canOpen={false} />));
  await act(async () => store.setState({ projectKnowledgePlanRequest: { projectContextId: 'project-1', planId: 'p1' } }));

  expect(opened).toEqual([]);
  expect(store.getState().projectKnowledgePlanRequest).toEqual({ projectContextId: 'project-1', planId: 'p1' });

  await act(async () => root.render(<Probe projectContextId="project-1" canOpen />));

  expect(opened).toEqual(['p1']);
  expect(store.getState().projectKnowledgePlanRequest).toBeNull();
});

test('opens the same plan again when it is asked for a second time', async () => {
  await act(async () => root.render(<Probe projectContextId="project-1" />));
  await act(async () => store.setState({ projectKnowledgePlanRequest: { projectContextId: 'project-1', planId: 'p1' } }));
  await act(async () => store.setState({ projectKnowledgePlanRequest: { projectContextId: 'project-1', planId: 'p1' } }));

  expect(opened).toEqual(['p1', 'p1']);
});
