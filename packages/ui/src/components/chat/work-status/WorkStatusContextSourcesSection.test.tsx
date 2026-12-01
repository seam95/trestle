import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { AssistantMessage, Message, Part, ToolPart } from '@/lib/pi/model';
import { piClient } from '@/lib/pi/client';
import { I18nProvider } from '@/lib/i18n';
import { setPiCatalog, usePiCatalogStore } from '@/stores/piCatalog';
import { useUIStore } from '@/stores/useUIStore';
import { SyncProvider } from '@/sync/sync-context';
import { getSyncChildStores } from '@/sync/sync-refs';
import { PresenceContext } from './presenceContext';
import { WorkStatusContextSourcesSection } from './WorkStatusContextSourcesSection';

const DIRECTORY = '/repo/app';
const SESSION_ID = 'ses_ctx';

const GLOBAL_NAMES = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'HTMLInputElement',
  'Element',
  'Node',
  'SVGElement',
  'Event',
  'KeyboardEvent',
  'MouseEvent',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'getComputedStyle',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

interface Harness {
  host: HTMLDivElement;
  root: Root | null;
  dom: Window;
  globals: Map<string, PropertyDescriptor | undefined>;
  reports: Array<[string, boolean]>;
  renders: number;
}

const createHarness = (): Harness => {
  const dom = new Window({ url: 'http://context-sources.test' });
  const globals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const values = {
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    HTMLInputElement: dom.HTMLInputElement,
    Element: dom.Element,
    Node: dom.Node,
    SVGElement: dom.SVGElement,
    Event: dom.Event,
    KeyboardEvent: dom.KeyboardEvent,
    MouseEvent: dom.MouseEvent,
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    getComputedStyle: dom.getComputedStyle.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const host = document.createElement('div');
  document.body.append(host);
  return { host, root: null, dom, globals, reports: [], renders: 0 };
};

const assistantMessage = (id: string): AssistantMessage => ({
  id,
  sessionID: SESSION_ID,
  role: 'assistant',
  time: { created: 10 },
  agent: 'build',
  providerID: 'p',
  modelID: 'm',
});

const readToolPart = (messageID: string, callID: string, path: string): ToolPart => ({
  id: `${messageID}:${callID}`,
  sessionID: SESSION_ID,
  messageID,
  type: 'tool',
  callID,
  tool: 'read',
  state: {
    status: 'completed',
    input: { path },
    output: '---\nname: ' + (path.split('/').at(-2) ?? 'skill') + '\ndescription: Skill description\n---\n',
    metadata: {},
    time: { start: 10, end: 11 },
  },
});

const skillCatalogEntry = (name: string, path: string) => ({
  name,
  description: `${name} description`,
  path,
  scope: 'project' as const,
  disableModelInvocation: false,
});

describe('WorkStatusContextSourcesSection', () => {
  let harness: Harness;
  let previousExpanded: ReturnType<typeof useUIStore.getState>['workStatusExpandedSections'];
  let previousOpenContextFile: ReturnType<typeof useUIStore.getState>['openContextFile'];
  let previousOpenSettingsAt: ReturnType<typeof useUIStore.getState>['openSettingsAt'];
  let previousFetch: typeof globalThis.fetch;
  let spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    harness = createHarness();
    previousExpanded = useUIStore.getState().workStatusExpandedSections;
    previousOpenContextFile = useUIStore.getState().openContextFile;
    previousOpenSettingsAt = useUIStore.getState().openSettingsAt;
    previousFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      return Response.json(url.includes('/api/fs/home') ? { home: '/home/test' } : {});
    }) as typeof globalThis.fetch;
    usePiCatalogStore.setState({ currentDirectory: null, revision: 0, directories: new Map() });
    useUIStore.setState({ workStatusExpandedSections: { contextSources: true } });

    spies = [
      spyOn(piClient, 'mcpStatus').mockResolvedValue({
        directory: DIRECTORY,
        projectTrusted: true,
        servers: [
          {
            name: 'context7',
            scope: 'user',
            source: 'user',
            transport: 'http',
            state: 'connected',
            enabled: true,
            fingerprint: 'fp1',
            target: 'https://context7.example',
          },
          {
            name: 'dbx',
            scope: 'project',
            source: 'project',
            transport: 'stdio',
            state: 'connected',
            enabled: true,
            fingerprint: 'fp2',
            target: 'dbx',
          },
        ],
      }),
      spyOn(piClient, 'subscribePushes').mockImplementation(() => () => undefined),
      spyOn(piClient, 'subscribeStatus').mockImplementation(() => () => undefined),
    ];

    setPiCatalog(
      DIRECTORY,
      [],
      Array.from({ length: 20 }, (_, index) => skillCatalogEntry(`skill-${index}`, `${DIRECTORY}/.agents/skills/skill-${index}/SKILL.md`)),
    );
  });

  afterEach(async () => {
    for (const spy of spies) spy.mockRestore();
    globalThis.fetch = previousFetch;
    if (harness.root) await act(async () => harness.root?.unmount());
    await act(async () => useUIStore.setState({
      workStatusExpandedSections: previousExpanded,
      openContextFile: previousOpenContextFile,
      openSettingsAt: previousOpenSettingsAt,
    }));
    await harness.dom.happyDOM.close();
    for (const [name, descriptor] of harness.globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  const render = async (sessionId: string | null = SESSION_ID): Promise<void> => {
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(harness.host);
    harness.root = root;
    await act(async () => {
      root.render(
        <I18nProvider>
          <SyncProvider sdk={{}} directory={DIRECTORY}>
            <PresenceContext.Provider value={(id, present) => { harness.reports.push([id, present]); }}>
              <React.Profiler id="context-sources" onRender={() => { harness.renders += 1; }}>
                <WorkStatusContextSourcesSection sessionId={sessionId} directory={DIRECTORY} />
              </React.Profiler>
            </PresenceContext.Provider>
          </SyncProvider>
        </I18nProvider>,
      );
    });
    await act(async () => { await Promise.resolve(); });
  };

  const setSessionMessages = async (messages: Message[], parts: Record<string, Part[]>): Promise<void> => {
    const store = getSyncChildStores().ensureChild(DIRECTORY, { bootstrap: false });
    await act(async () => {
      store.setState((state) => ({
        ...state,
        message: { ...state.message, [SESSION_ID]: messages },
        part: { ...state.part, ...parts },
      }));
    });
  };

  const findRowButtonByLabel = (label: string): HTMLButtonElement | undefined => (
    Array.from(harness.host.querySelectorAll('button')).find((button) => {
      if (button.getAttribute('aria-label') === label) return true;
      const labelledBy = button.getAttribute('aria-labelledby');
      if (!labelledBy) return false;
      return document.getElementById(labelledBy)?.textContent === label;
    })
  );

  test('shows loaded skill count (0 then 1) instead of directory catalog count, and auto-expands on 0 -> 1', async () => {
    await render();
    const initialText = harness.host.textContent ?? '';
    expect(initialText).toContain('0 skills');
    expect(initialText).not.toContain('20');
    expect(harness.reports.at(-1)).toEqual(['contextSources', true]);

    expect(findRowButtonByLabel('Skills')).toBeUndefined();

    await setSessionMessages(
      [assistantMessage('a1')],
      { a1: [readToolPart('a1', 'c1', '.agents/skills/skill-0/SKILL.md')] },
    );

    const afterLoadText = harness.host.textContent ?? '';
    expect(afterLoadText).toContain('1 skill');
    expect(afterLoadText).toContain('skill-0');
    const skillsButtonAfter = findRowButtonByLabel('Skills');
    expect(skillsButtonAfter?.getAttribute('aria-expanded')).toBe('true');
  });

  test('persists manual collapse and stays collapsed when a second skill loads', async () => {
    await render();
    await setSessionMessages(
      [assistantMessage('a1')],
      { a1: [readToolPart('a1', 'c1', '.agents/skills/skill-0/SKILL.md')] },
    );

    const skillsButton = findRowButtonByLabel('Skills');
    expect(skillsButton).toBeDefined();
    await act(async () => { skillsButton?.click(); });

    expect(useUIStore.getState().workStatusExpandedSections['contextSources.skills']).toBe(false);
    expect(harness.host.textContent).not.toContain('skill-0');

    await setSessionMessages(
      [assistantMessage('a1'), assistantMessage('a2')],
      {
        a1: [readToolPart('a1', 'c1', '.agents/skills/skill-0/SKILL.md')],
        a2: [readToolPart('a2', 'c2', '.agents/skills/skill-1/SKILL.md')],
      },
    );

    expect(harness.host.textContent).toContain('2 skills');
    expect(harness.host.textContent).not.toContain('skill-0');
    expect(harness.host.textContent).not.toContain('skill-1');
  });

  test('opens skill file via openContextFile (including fallback paths) and built-in skills via Settings', async () => {
    const openedFiles: Array<[string, string]> = [];
    const openedSettings: Array<[string, string | null | undefined]> = [];
    useUIStore.setState({
      openContextFile: (dir, filePath) => { openedFiles.push([dir, filePath]); },
      openSettingsAt: (page, item) => { openedSettings.push([page, item]); },
    });

    await render();
    await setSessionMessages(
      [assistantMessage('a1')],
      {
        a1: [
          readToolPart('a1', 'c1', '.agents/skills/pialo-change-discipline/SKILL.md'),
          {
            id: 'a1:c2',
            sessionID: SESSION_ID,
            messageID: 'a1',
            type: 'tool',
            callID: 'c2',
            tool: 'skill',
            state: {
              status: 'completed',
              input: { id: 'builtin-helper' },
              output: '<skill_content/>',
              metadata: { name: 'builtin-helper', directory: 'skill://builtin-helper' },
              time: { start: 12, end: 13 },
            },
          },
        ],
      },
    );

    const fileRow = harness.host.querySelector<HTMLButtonElement>('button[aria-label="Open skill pialo-change-discipline"]');
    const builtinRow = harness.host.querySelector<HTMLButtonElement>('button[aria-label="Open skill builtin-helper"]');
    expect(fileRow).not.toBeNull();
    expect(builtinRow).not.toBeNull();

    await act(async () => { fileRow?.click(); });
    await act(async () => { builtinRow?.click(); });

    expect(openedFiles).toEqual([[DIRECTORY, `${DIRECTORY}/.agents/skills/pialo-change-discipline/SKILL.md`]]);
    expect(openedSettings).toEqual([['skills.installed', 'skills.list']]);
  });

  test('places expand toggles on the leading icon on desktop and avoids re-renders during text streaming', async () => {
    await render();
    await setSessionMessages(
      [assistantMessage('a1')],
      {
        a1: [
          readToolPart('a1', 'c1', '.agents/skills/skill-0/SKILL.md'),
          { id: 'a1:text:0', sessionID: SESSION_ID, messageID: 'a1', type: 'text', text: 'Checking' },
        ],
      },
    );

    const skillsButton = findRowButtonByLabel('Skills');
    const mcpButton = findRowButtonByLabel('MCP servers');
    expect(skillsButton).toBeDefined();
    expect(mcpButton).toBeDefined();
    expect(skillsButton?.parentElement?.querySelectorAll('svg')).toHaveLength(2);
    expect(mcpButton?.parentElement?.querySelectorAll('svg')).toHaveLength(2);

    const rendersBeforeStreaming = harness.renders;
    await setSessionMessages(
      [assistantMessage('a1')],
      {
        a1: [
          readToolPart('a1', 'c1', '.agents/skills/skill-0/SKILL.md'),
          { id: 'a1:text:0', sessionID: SESSION_ID, messageID: 'a1', type: 'text', text: 'Checking more tokens streaming in...' },
        ],
      },
    );
    expect(harness.renders).toBe(rendersBeforeStreaming);

    await setSessionMessages(
      [assistantMessage('a1')],
      {
        a1: [
          readToolPart('a1', 'c1', '.agents/skills/skill-0/SKILL.md'),
          readToolPart('a1', 'c2', '.agents/skills/skill-1/SKILL.md'),
          { id: 'a1:text:0', sessionID: SESSION_ID, messageID: 'a1', type: 'text', text: 'Checking more tokens streaming in...' },
        ],
      },
    );
    expect(harness.renders).toBeGreaterThan(rendersBeforeStreaming);
  });
});
