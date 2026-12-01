import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';

import type { Metadata, ToolInput, ToolPart as ToolPartData, ToolState } from '@/lib/pi/model';
import { I18nProvider } from '@/lib/i18n';
import { ThemeSystemContext, type ThemeContextValue } from '@/contexts/theme-system-context';
import { getDefaultTheme } from '@/lib/theme/themes';
import { ChildStoreManager } from '@/sync/child-store';
import { SessionMessageLoader } from '@/sync/session-message-loader';
import { SyncRuntimeContext, type SyncRuntime } from '@/sync/sync-runtime-context';

const happyWindow = new Window({ url: 'http://localhost' });
const globals = {
  window: happyWindow,
  Window: happyWindow.Window,
  Event: happyWindow.Event,
  CustomEvent: happyWindow.CustomEvent,
  document: happyWindow.document,
  navigator: happyWindow.navigator,
  localStorage: happyWindow.localStorage,
  customElements: happyWindow.customElements,
  Node: happyWindow.Node,
  Text: happyWindow.Text,
  NodeList: happyWindow.NodeList,
  Element: happyWindow.Element,
  HTMLElement: happyWindow.HTMLElement,
  SVGElement: happyWindow.SVGElement,
  requestAnimationFrame: happyWindow.requestAnimationFrame.bind(happyWindow),
  cancelAnimationFrame: happyWindow.cancelAnimationFrame.bind(happyWindow),
  getComputedStyle: happyWindow.getComputedStyle.bind(happyWindow),
  ResizeObserver: happyWindow.ResizeObserver,
  MutationObserver: happyWindow.MutationObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [name, value] of Object.entries(globals)) {
  originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

const { default: ToolPart } = await import('./ToolPart');

const unexpectedThemeChange = (): never => { throw new Error('Rendering must not change the theme'); };
const theme = getDefaultTheme(false);
const themeContext: ThemeContextValue = {
  currentTheme: theme,
  availableThemes: [theme],
  setTheme: unexpectedThemeChange,
  customThemesLoading: false,
  reloadCustomThemes: unexpectedThemeChange,
  importTheme: unexpectedThemeChange,
  deleteImportedTheme: unexpectedThemeChange,
  customThemeIds: [],
  isSystemPreference: false,
  setSystemPreference: unexpectedThemeChange,
  themeMode: 'light',
  setThemeMode: unexpectedThemeChange,
  lightThemeId: theme.metadata.id,
  darkThemeId: getDefaultTheme(true).metadata.id,
  activeLightThemeId: theme.metadata.id,
  activeDarkThemeId: getDefaultTheme(true).metadata.id,
  setLightThemePreference: unexpectedThemeChange,
  setDarkThemePreference: unexpectedThemeChange,
};

afterAll(async () => {
  await happyWindow.happyDOM.abort();
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

let container: HTMLDivElement;
let root: Root;
let runtime: SyncRuntime;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const childStores = new ChildStoreManager();
  const sdk = {
    getSessionMessages: async () => ({ items: [], cursor: {} }),
  };
  runtime = {
    childStores,
    messageLoader: new SessionMessageLoader(childStores, { sdk, runtimeKey: 'test' }),
    runtimeKey: 'test',
    sdk,
    currentDirectory: { get: () => '', subscribe: () => () => undefined },
  };
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

const renderPart = async (tool: string, state: ToolState, isExpanded = false) => {
  const part: ToolPartData = {
    id: 'change',
    sessionID: 'session',
    messageID: 'message',
    type: 'tool',
    tool,
    callID: 'change',
    state,
  };
  await act(async () => {
    root.render(
      <I18nProvider>
        <SyncRuntimeContext.Provider value={runtime}>
          <ThemeSystemContext.Provider value={themeContext}>
            <ToolPart part={part} isExpanded={isExpanded} isMobile={false} onToggle={() => undefined} />
          </ThemeSystemContext.Provider>
        </SyncRuntimeContext.Provider>
      </I18nProvider>,
    );
  });
};

const completedState = (metadata: Metadata, input: ToolInput = {}): ToolState => ({
  status: 'completed',
  input,
  metadata,
  output: 'ok',
  time: { start: 1, end: 2 },
});

describe('ToolPart diff counts', () => {
  test('renders +added -removed on edit, patch, and write rows from reported diff metadata', async () => {
    const overwritePatch = '--- src/notes.md\n+++ src/notes.md\n@@ -1,3 +1,3 @@\n-alpha\n+alpha revised\n beta\n gamma\n';
    const newFilePatch = '--- src/new.ts\n+++ src/new.ts\n@@ -0,0 +1,2 @@\n+one\n+two\n';

    await renderPart('edit', completedState({ patch: overwritePatch }, { path: 'src/notes.md' }));
    expect(container.textContent).toContain('+1 −1');

    await renderPart('patch', completedState({ files: [{ file: 'src/a.ts', additions: 0, deletions: 4, status: 'deleted' }] }));
    expect(container.textContent).toContain('+0 −4');

    await renderPart('write', completedState({ patch: overwritePatch }, { path: 'src/notes.md', content: 'alpha revised\nbeta\ngamma' }));
    expect(container.textContent).toContain('+1 −1');
    expect(container.textContent).not.toContain('+3');

    await renderPart('write', completedState({ patch: newFilePatch }, { path: 'src/new.ts', content: 'one\ntwo\n' }));
    expect(container.textContent).toContain('+2 −0');

    // Legacy write calls without diff metadata fall back to +lines with zero deletions hidden.
    await renderPart('write', completedState({}, { path: 'src/legacy.ts', content: 'one\ntwo\nthree' }));
    expect(container.textContent).toContain('+3');
    expect(container.textContent).not.toContain('−0');
  });

  test('renders only the reported diff when an expanded write row has a valid patch', async () => {
    const overwritePatch = '--- src/notes.md\n+++ src/notes.md\n@@ -1,3 +1,3 @@\n-alpha\n+alpha revised\n beta\n gamma\n';
    const input = { path: 'src/notes.md', content: 'alpha revised\nbeta\ngamma' };

    await renderPart('write', completedState({ patch: overwritePatch }, input), true);
    expect(container.querySelectorAll('.tool-input-surface')).toHaveLength(0);
    expect(container.querySelectorAll('button[aria-label="Open file at first change"]')).toHaveLength(1);

    await renderPart('write', completedState({}, input), true);
    expect(container.querySelectorAll('.tool-input-surface')).toHaveLength(1);
    expect(container.querySelectorAll('button[aria-label="Open file at first change"]')).toHaveLength(0);
  });

  test('renders unchanged write input as plain text instead of a green diff and counts ---/++ lines inside hunks', async () => {
    const unchangedFiles = [{ file: 'src/same.ts', additions: 0, deletions: 0, status: 'modified' }];
    await renderPart('write', completedState({ files: unchangedFiles }, { path: 'src/same.ts', content: 'const x = 1;\n' }), true);
    expect(container.textContent).toContain('+0 −0');
    expect(container.querySelectorAll('.tool-input-surface pre')).toHaveLength(1);
    expect(container.textContent).not.toContain('@@ -0,0 +1,1 @@');

    const markdownHrPatch = '--- src/doc.md\n+++ src/doc.md\n@@ -1,3 +1,1 @@\n----\n title: x\n----\n';
    await renderPart('write', completedState({ patch: markdownHrPatch }, { path: 'src/doc.md', content: 'title: x\n' }));
    expect(container.textContent).toContain('+0 −2');

    const cppPatch = '--- src/main.cpp\n+++ src/main.cpp\n@@ -0,0 +1,2 @@\n+++count;\n+--count;\n';
    await renderPart('write', completedState({ patch: cppPatch }, { path: 'src/main.cpp', content: '++count;\n--count;\n' }));
    expect(container.textContent).toContain('+2 −0');
  });
});
