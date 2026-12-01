import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import type { WireBackgroundCommand } from '@pialo/contracts';

import type { ToolPart } from '@/lib/pi/model';
import { piClient } from '@/lib/pi/client';
import { I18nProvider } from '@/lib/i18n';
import { ThemeSystemContext, type ThemeContextValue } from '@/contexts/theme-system-context';
import { getDefaultTheme } from '@/lib/theme/themes';
import { ChildStoreManager } from '@/sync/child-store';
import { SessionMessageLoader } from '@/sync/session-message-loader';
import { SyncRuntimeContext, type SyncRuntime } from '@/sync/sync-runtime-context';
import { applySessionResourcesChanged, resetBackgroundShells } from '@/sync/background-shells';
import { BackgroundCommandToolPartContent } from './BackgroundCommandToolPartContent';

const SESSION_ID = 'ses_1';
const COMMAND_ID = 'bg-11111111-1111-4111-8111-111111111111';
const COMMAND = 'bun run changelog:check && bun run build\nbun run type-check && bun run lint';
const START_TEXT = `Started background command ${COMMAND_ID}: ${COMMAND}`;

const exited: WireBackgroundCommand = {
  id: COMMAND_ID, command: COMMAND, status: 'exited', startedAt: 1000, endedAt: 61_000, exitCode: 0, truncated: false,
};

const startPart: ToolPart = {
  id: 'prt_1',
  sessionID: SESSION_ID,
  messageID: 'msg_1',
  type: 'tool',
  callID: 'call_1',
  tool: 'background_command',
  state: {
    status: 'completed',
    input: { action: 'start', command: COMMAND },
    output: START_TEXT,
    metadata: { commandId: COMMAND_ID },
    time: { start: 1000, end: 1100 },
  },
};

const outputPart: ToolPart = {
  ...startPart,
  id: 'prt_2',
  callID: 'call_2',
  state: {
    status: 'completed',
    input: { action: 'output', commandId: COMMAND_ID },
    output: 'FINAL_LOG',
    metadata: { commandId: COMMAND_ID },
    time: { start: 2000, end: 2100 },
  },
};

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

describe('BackgroundCommandToolPartContent', () => {
  let dom: Window;
  let root: Root;
  let container: HTMLDivElement;
  let runtime: SyncRuntime;
  const savedGlobals = new Map<string, PropertyDescriptor | undefined>();

  beforeEach(() => {
    dom = new Window({ url: 'http://localhost/' });
    const values = {
      window: dom,
      Window: dom.Window,
      document: dom.document,
      navigator: dom.navigator,
      localStorage: dom.localStorage,
      sessionStorage: dom.sessionStorage,
      customElements: dom.customElements,
      Node: dom.Node,
      Text: dom.Text,
      NodeList: dom.NodeList,
      Element: dom.Element,
      HTMLElement: dom.HTMLElement,
      SVGElement: dom.SVGElement,
      Event: dom.Event,
      CustomEvent: dom.CustomEvent,
      requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
      cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
      getComputedStyle: dom.getComputedStyle.bind(dom),
      ResizeObserver: dom.ResizeObserver,
      MutationObserver: dom.MutationObserver,
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [key, value] of Object.entries(values)) {
      savedGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    const childStores = new ChildStoreManager();
    runtime = {
      childStores,
      messageLoader: new SessionMessageLoader(childStores, { sdk: piClient, runtimeKey: 'test' }),
      runtimeKey: 'test',
      sdk: piClient,
      currentDirectory: { get: () => '/repo', subscribe: () => () => undefined },
    };
    resetBackgroundShells();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    resetBackgroundShells();
    await dom.happyDOM.close();
    for (const [key, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    savedGlobals.clear();
  });

  const render = async (isExpanded: boolean, part: ToolPart = startPart): Promise<void> => {
    await act(async () => {
      root.render(
        <I18nProvider>
          <SyncRuntimeContext.Provider value={runtime}>
            <ThemeSystemContext.Provider value={themeContext}>
              <BackgroundCommandToolPartContent
                part={part}
                commandId={COMMAND_ID}
                isExpanded={isExpanded}
                isMobile={false}
                onToggle={() => undefined}
              />
            </ThemeSystemContext.Provider>
          </SyncRuntimeContext.Provider>
        </I18nProvider>,
      );
    });
    for (let turn = 0; turn < 6; turn += 1) await act(async () => { await Promise.resolve(); });
  };

  test('an expanded card reads the host log of a command the index does not list', async () => {
    const reads: string[] = [];
    const output = spyOn(piClient, 'backgroundCommandOutput').mockImplementation(async (_sessionId, commandId) => {
      reads.push(commandId);
      return { command: exited, output: 'FINAL_LOG\n' };
    });
    try {
      await render(false);
      expect(reads).toEqual([]);

      await render(true);
      expect(reads).toEqual([COMMAND_ID]);
      expect(container.textContent).toContain('FINAL_LOG');
      expect(container.textContent).not.toContain(START_TEXT);
    } finally {
      output.mockRestore();
    }
  });

  test('a start row shows the first line of its command collapsed and the whole command expanded, without the key-value input', async () => {
    spyOn(piClient, 'backgroundCommandOutput').mockImplementation(async () => ({ command: exited, output: 'FINAL_LOG' }));

    await render(false);
    const collapsed = container.textContent ?? '';
    expect(collapsed).toContain('bun run changelog:check && bun run build');
    expect(collapsed).not.toContain('bun run type-check && bun run lint');

    await render(true);
    const expanded = container.textContent ?? '';
    expect(expanded).toContain(COMMAND);
    expect(expanded).not.toContain('Action:');
  });

  test('an output row takes its command from the resource snapshot while the command runs and after it ends', async () => {
    const running: WireBackgroundCommand = { id: COMMAND_ID, command: COMMAND, status: 'running', startedAt: 1000, truncated: false };
    const listCommands = (commands: WireBackgroundCommand[]) => act(async () => {
      applySessionResourcesChanged(SESSION_ID, { sessionId: SESSION_ID, subagents: [], backgroundCommands: commands });
    });
    await listCommands([running]);
    spyOn(piClient, 'backgroundCommandOutput').mockImplementation(async () => ({ command: running, output: '' }));

    await render(false, outputPart);
    expect(container.textContent).toContain('bun run changelog:check && bun run build');
    expect(container.textContent).not.toContain('Command id');

    await listCommands([exited]);
    await render(false, outputPart);
    expect(container.textContent).toContain('bun run changelog:check && bun run build');

    await render(true, outputPart);
    const expanded = container.textContent ?? '';
    expect(expanded).toContain(COMMAND);
    expect(expanded).toContain('FINAL_LOG');
    expect(expanded).not.toContain('Action:');
    expect(expanded).not.toContain('Command id');
  });
});
