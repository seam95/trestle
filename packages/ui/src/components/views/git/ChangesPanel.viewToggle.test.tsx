import React, { act } from 'react';
import { afterEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { GitStatus } from '@/lib/api/types';
import type { ChangesGroupConfig } from './ChangesPanel';

const dom = new Window({ url: 'http://localhost', width: 1440, height: 900 });
Object.assign(globalThis, {
  window: dom, document: dom.document, navigator: dom.navigator,
  Element: dom.Element, HTMLElement: dom.HTMLElement, Node: dom.Node,
  Event: dom.Event, CustomEvent: dom.CustomEvent, MouseEvent: dom.MouseEvent, ResizeObserver: dom.ResizeObserver,
  getComputedStyle: dom.getComputedStyle.bind(dom),
  requestAnimationFrame: dom.requestAnimationFrame.bind(dom), cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
  IS_REACT_ACT_ENVIRONMENT: true,
});

const { useUIStore } = await import('@/stores/useUIStore');
const { AUTO_SAVE_KEYS } = await import('@/lib/settings/registry');
const { I18nProvider } = await import('@/lib/i18n');
const { ChangesPanel } = await import('./ChangesPanel');
const { createRoot } = await import('react-dom/client');

const entry = (path: string): GitStatus['files'][number] => ({ path, index: ' ', working_dir: 'M' });
const group = (id: string): ChangesGroupConfig => ({
  id, title: id, entries: [entry(`${id}/nested/file.ts`)], statsScope: 'working',
  actionSymbol: '+', actionAllLabel: `stage all ${id}`, onActionAll: () => undefined,
  getActionLabel: () => 'stage', onActionFile: () => undefined, onViewDiff: () => undefined, onRevertFile: () => undefined,
});

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  useUIStore.setState({ gitChangesViewMode: 'flat' });
});

test('the changes list toggles between the flat list and the tree, and the choice auto-saves', async () => {
  useUIStore.setState({ gitChangesViewMode: 'flat' });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(
    <I18nProvider><ChangesPanel groups={[group('unstaged'), group('staged')]} diffStats={{ staged: {}, working: {} }} revertingPaths={new Set()} /></I18nProvider>,
  ));

  const toggles = [...container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')];
  expect(toggles).toHaveLength(1);
  expect(toggles[0]?.getAttribute('aria-label')).toBe('Show as tree');

  await act(async () => toggles[0]?.click());
  expect(useUIStore.getState().gitChangesViewMode).toBe('tree');
  expect(AUTO_SAVE_KEYS).toContain('gitChangesViewMode');
  expect(container.querySelector('button[aria-pressed="true"]')?.getAttribute('aria-label')).toBe('Show as flat list');
});

test('a saved tree choice renders the list as a tree without another click', async () => {
  useUIStore.setState({ gitChangesViewMode: 'tree' });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(
    <I18nProvider><ChangesPanel groups={[group('unstaged')]} diffStats={{ staged: {}, working: {} }} revertingPaths={new Set()} /></I18nProvider>,
  ));
  expect(container.querySelector('button[aria-pressed="true"]')).not.toBeNull();
});
