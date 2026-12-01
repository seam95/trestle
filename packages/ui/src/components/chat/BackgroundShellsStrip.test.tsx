import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import type { Session } from '@/lib/pi/model';
import type { SessionResourcesSnapshot, WireBackgroundCommand } from '@pialo/contracts';
import { I18nProvider } from '@/lib/i18n';
import { formatMessage, useI18nStore } from '@/lib/i18n/store';
import { piClient } from '@/lib/pi/client';
import { toast } from '@/components/ui';
import { resetBackgroundShells, applySessionResourcesChanged } from '@/sync/background-shells';
import { resetBackgroundCommandStopping } from '@/sync/background-command-actions';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { BackgroundShellsStrip } from './BackgroundShellsStrip';

const ROOT = 'ses_root';
const CHILD = 'ses_child';

const command = (id: string, text: string): WireBackgroundCommand => ({
  id,
  command: text,
  status: 'running',
  startedAt: 1000,
  truncated: false,
  directory: '/repo',
});

const resources = (sessionId: string, backgroundCommands: WireBackgroundCommand[]): SessionResourcesSnapshot => ({
  sessionId,
  subagents: [],
  backgroundCommands,
});

const childSession = {
  id: CHILD,
  parentID: ROOT,
  projectID: 'proj',
  directory: '/repo',
  title: 'child',
  cost: 0,
  tokens: { input: 0, output: 0 },
  time: { created: 1, updated: 1 },
} satisfies Session;

const must = <T,>(value: T | undefined): T => {
  if (value === undefined) throw new Error('The element is missing');
  return value;
};

describe('BackgroundShellsStrip', () => {
  let dom: Window;
  let root: Root;
  let host: HTMLDivElement;
  let restoreGlobals: () => void;
  let stopCalls: Array<[string, string]>;
  let stopImpl: (sessionId: string, commandId: string) => Promise<boolean>;
  let snapshotFor: (sessionId: string) => SessionResourcesSnapshot;
  let stopSpy: ReturnType<typeof spyOn>;
  let resourcesSpy: ReturnType<typeof spyOn>;
  let toastSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    dom = new Window({ url: 'http://localhost' });
    const globals = {
      window: dom,
      document: dom.document,
      localStorage: dom.localStorage,
      sessionStorage: dom.sessionStorage,
      navigator: dom.navigator,
      Node: dom.Node,
      Element: dom.Element,
      HTMLElement: dom.HTMLElement,
      MouseEvent: dom.MouseEvent,
      Event: dom.Event,
      CustomEvent: dom.CustomEvent,
      KeyboardEvent: dom.KeyboardEvent,
      DOMRect: dom.DOMRect,
      MutationObserver: dom.MutationObserver,
      ResizeObserver: dom.ResizeObserver,
      getComputedStyle: dom.getComputedStyle.bind(dom),
      requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
      cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    const previous = Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
    for (const [name, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    restoreGlobals = () => {
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    };
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    resetBackgroundShells();
    resetBackgroundCommandStopping();
    useGlobalSessionsStore.getState().upsertSessions([childSession]);
    stopCalls = [];
    stopImpl = async () => true;
    snapshotFor = (sessionId) => resources(sessionId, []);
    stopSpy = spyOn(piClient, 'stopBackgroundCommand').mockImplementation(async (sessionId, commandId) => {
      stopCalls.push([sessionId, commandId]);
      return stopImpl(sessionId, commandId);
    });
    resourcesSpy = spyOn(piClient, 'sessionResources').mockImplementation(async (sessionId) => snapshotFor(sessionId));
    toastSpy = spyOn(toast, 'error').mockImplementation(() => '');
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    stopSpy.mockRestore();
    resourcesSpy.mockRestore();
    toastSpy.mockRestore();
    resetBackgroundShells();
    resetBackgroundCommandStopping();
    useGlobalSessionsStore.getState().resetForRuntimeSwitch();
    host.remove();
    restoreGlobals();
  });

  const render = async (): Promise<void> => {
    await act(async () => {
      root.render(
        <I18nProvider>
          <BackgroundShellsStrip sessionId={ROOT} directory="/repo" />
        </I18nProvider>,
      );
    });
  };

  const flush = async (): Promise<void> => {
    for (let index = 0; index < 12; index += 1) await Promise.resolve();
  };

  const click = async (button: HTMLButtonElement): Promise<void> => {
    await act(async () => {
      button.click();
      await flush();
    });
  };

  const buttons = (): HTMLButtonElement[] => Array.from(host.querySelectorAll('button'));
  const stopAllLabel = (): string => formatMessage(useI18nStore.getState().dictionary, 'chat.backgroundShells.stopAll');
  const rowStop = (text: string): HTMLButtonElement | undefined => (
    buttons().find((button) => button.getAttribute('aria-label')?.includes(text))
  );
  const stopAll = (): HTMLButtonElement | undefined => (
    buttons().find((button) => button.textContent?.trim() === stopAllLabel())
  );
  const expand = (): HTMLButtonElement | undefined => (
    buttons().find((button) => button.hasAttribute('aria-expanded'))
  );

  test('stopping one command sends the request for its own session', async () => {
    applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]), '/repo');
    await render();
    await click(must(rowStop('sleep 60')));
    expect(stopCalls).toEqual([[ROOT, 'bg_root']]);
  });

  test('stop all sends one request per command, including a subagent session', async () => {
    applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]), '/repo');
    applySessionResourcesChanged(CHILD, resources(CHILD, [command('bg_child', 'sleep 30')]), '/repo');
    await render();
    await click(must(expand()));
    await click(must(stopAll()));
    expect(stopCalls.sort((left, right) => (left[0] ?? '').localeCompare(right[0] ?? ''))).toEqual([
      [CHILD, 'bg_child'],
      [ROOT, 'bg_root'],
    ]);
  });

  test('one failed stop keeps the other request and reports it once', async () => {
    applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]), '/repo');
    applySessionResourcesChanged(CHILD, resources(CHILD, [command('bg_child', 'sleep 30')]), '/repo');
    stopImpl = async (_sessionId, commandId) => {
      if (commandId === 'bg_child') throw new Error('offline');
      return true;
    };
    await render();
    await click(must(expand()));
    await click(must(stopAll()));
    expect(stopCalls).toHaveLength(2);
    expect(toastSpy).toHaveBeenCalledTimes(1);
  });

  test('a host answer of false keeps the command until the reread ends it', async () => {
    applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]), '/repo');
    stopImpl = async () => false;
    await render();
    await click(must(rowStop('sleep 60')));
    expect(stopCalls).toEqual([[ROOT, 'bg_root']]);
    expect(useGlobalSessionsStore.getState().entityById.get(CHILD)?.parentID).toBe(ROOT);
    expect(toastSpy).not.toHaveBeenCalled();
  });

  test('a failed request restores the button for a second try', async () => {
    applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]), '/repo');
    stopImpl = async () => { throw new Error('offline'); };
    await render();
    await click(must(rowStop('sleep 60')));
    expect(toastSpy).toHaveBeenCalledTimes(1);
    stopImpl = async () => true;
    await click(must(rowStop('sleep 60')));
    expect(stopCalls).toHaveLength(2);
  });

  test('a host change clears the commands from the strip', async () => {
    applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]), '/repo');
    await render();
    expect(rowStop('sleep 60')).toBeDefined();
    await act(async () => {
      resetBackgroundShells();
    });
    expect(rowStop('sleep 60')).toBeUndefined();
  });

  test('a stop the host change ends reports no error and leaves the button usable', async () => {
    applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]), '/repo');
    let rejectStop: (error: Error) => void = () => {};
    stopImpl = () => new Promise<boolean>((_resolve, reject) => { rejectStop = reject; });
    await render();
    await click(must(rowStop('sleep 60')));
    expect(stopCalls).toEqual([[ROOT, 'bg_root']]);
    expect(must(rowStop('sleep 60')).disabled).toBe(true);
    await act(async () => {
      resetBackgroundShells();
      rejectStop(Object.assign(new Error('The host changed while the request was pending.'), { code: 'HOST_CHANGED' }));
      await flush();
    });
    expect(toastSpy).not.toHaveBeenCalled();
    await act(async () => {
      applySessionResourcesChanged(ROOT, resources(ROOT, [command('bg_root', 'sleep 60')]), '/repo');
      await flush();
    });
    expect(must(rowStop('sleep 60')).disabled).toBe(false);
  });
});
