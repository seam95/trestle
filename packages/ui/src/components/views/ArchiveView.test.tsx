import { afterAll, afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import type { Session } from '@/lib/pi/model';
import type { DesktopSettings } from '@/lib/settings/registry';
import { createProjectIdFromPath } from '@/lib/projectId';

const browser = new Window({ url: 'http://localhost' });
let root: Root;
const descriptors = new Map<string, PropertyDescriptor | undefined>();
// React DOM detects input-event support when imported, so install the DOM first.
for (const [key, value] of Object.entries({
  window: browser, document: browser.document, Event: browser.Event, CustomEvent: browser.CustomEvent,
  navigator: browser.navigator, localStorage: browser.localStorage, Element: browser.Element,
  HTMLElement: browser.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
  Node: browser.Node, MouseEvent: browser.MouseEvent, DOMRect: browser.DOMRect,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: (callback: FrameRequestCallback) => { callback(0); return 1; },
  cancelAnimationFrame: () => undefined,
})) {
  descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true });
}
const PROJECT = { id: createProjectIdFromPath('/workspace'), path: '/workspace' };
const registeredSettings = (): DesktopSettings => ({ projects: [PROJECT] });
const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
  const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost');
  const { pathname: path } = url;
  if (path === '/api/config/settings') return Response.json(registeredSettings());
  if (path.endsWith('/fs/home')) return Response.json({ home: '/home/test' });
  if (path.endsWith('/fs/directory-stats')) return Response.json({ results: [] });
  if (path.endsWith('/archives')) return Response.json({ archives: [] });
  if (path === '/api/config' || path === '/api/project') return Response.json([]);
  if (path.endsWith('/session/active')) return Response.json({ data: {} });
  return Response.json({ data: [], cursor: {} });
});

const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { useUIStore } = await import('@/stores/useUIStore');
const { useGlobalSessionsStore } = await import('@/stores/useGlobalSessionsStore');
const { useProjectsStore } = await import('@/stores/useProjectsStore');
const { useSessionUIStore } = await import('@/sync/session-ui-store');
const { ArchiveView } = await import('./ArchiveView');

const initialUI = useUIStore.getState();
const initialSessions = useGlobalSessionsStore.getState();
const initialProjects = useProjectsStore.getState();
const initialSessionUI = useSessionUIStore.getState();
const initialUnarchive = useSessionUIStore.getState().unarchiveSession;

const session = (id: string, title: string, archived = 2): Session => ({
  id, title, projectID: PROJECT.id, cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  directory: '/workspace',
  time: { created: 1, updated: 1, archived },
});

const rowTitles = () => [...document.querySelectorAll<HTMLElement>('[data-archive-page] [role="button"]')]
  .map((row) => row.textContent ?? '')
  .filter(Boolean);

beforeEach(() => {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  browser.localStorage.clear();
  useUIStore.setState({ isArchivePageOpen: true });
  useProjectsStore.setState({ projects: [PROJECT] });
  useGlobalSessionsStore.setState({
    archivedSessions: [session('ses_one', 'Release notes'), session('ses_two', 'Roadmap')],
    activeSessions: [session('ses_active', 'Active session', 0)],
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  useSessionUIStore.setState({ ...initialSessionUI, unarchiveSession: initialUnarchive });
  useUIStore.setState(initialUI);
  useGlobalSessionsStore.setState(initialSessions);
  useProjectsStore.setState(initialProjects);
  document.body.replaceChildren();
});

afterAll(async () => {
  await browser.happyDOM.close();
  fetchSpy.mockRestore();
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

test('archive lists archived sessions, never active ones', async () => {
  await act(async () => root.render(<I18nProvider><ArchiveView /></I18nProvider>));
  const titles = rowTitles();
  expect(titles.some((title) => title.includes('Release notes'))).toBe(true);
  expect(titles.some((title) => title.includes('Roadmap'))).toBe(true);
  expect(titles.some((title) => title.includes('Active session'))).toBe(false);
});

test('the archive search field narrows the listed sessions by title', async () => {
  await act(async () => root.render(<I18nProvider><ArchiveView /></I18nProvider>));
  const input = browser.document.querySelector('input');
  if (!input) throw new Error('Archive search input missing');
  const setValue = Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, 'value')?.set;
  if (!setValue) throw new Error('Input value setter missing');
  await act(async () => {
    setValue.call(input, 'road');
    input.dispatchEvent(new browser.Event('input', { bubbles: true }));
    input.dispatchEvent(new browser.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  const titles = rowTitles();
  expect(titles.some((title) => title.includes('Roadmap'))).toBe(true);
  expect(titles.some((title) => title.includes('Release notes'))).toBe(false);
});

test('restoring an archived session unarchives it', async () => {
  const restored: string[] = [];
  useSessionUIStore.setState({
    unarchiveSession: async (id: string) => { restored.push(id); return true; },
  });
  await act(async () => root.render(<I18nProvider><ArchiveView /></I18nProvider>));
  const restore = [...document.querySelectorAll<HTMLButtonElement>('button')]
    .find((button) => button.getAttribute('aria-label')?.toLowerCase().includes('restore'));
  if (!restore) throw new Error('Restore action missing');
  await act(async () => restore.click());
  expect(restored).toEqual(['ses_one']);
});
