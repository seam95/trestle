import { expect, spyOn, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import type { WireBackgroundCommand } from '@pialo/contracts';
import { piClient } from '@/lib/pi/client';
import { useBackgroundCommandOutput } from './useBackgroundCommandOutput';

const COMMAND_ID = 'bg-22222222-2222-4222-8222-222222222222';

const command = (status: WireBackgroundCommand['status']): WireBackgroundCommand => ({
  id: COMMAND_ID,
  command: 'sleep 60',
  status,
  startedAt: 1000,
  endedAt: status === 'running' ? undefined : 2000,
  truncated: false,
  directory: '/repo',
});

const Probe: React.FC<{ enabled: boolean }> = ({ enabled }) => {
  const { output, settled } = useBackgroundCommandOutput('ses_1', COMMAND_ID, enabled);
  return <span>{`${settled ? 'settled' : 'live'}:${output}`}</span>;
};

test('a collapsed card reads nothing and an expanded settled card shows the last tail', async () => {
  const dom = new Window({ url: 'http://localhost' });
  const globals = {
    window: dom,
    document: dom.document,
    localStorage: dom.localStorage,
    sessionStorage: dom.sessionStorage,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    Node: dom.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root: Root = createRoot(host);
  const reads: string[] = [];
  const spy = spyOn(piClient, 'backgroundCommandOutput').mockImplementation(async () => {
    reads.push(COMMAND_ID);
    return { command: command('exited'), output: 'final tail\n' };
  });
  try {
    await act(async () => root.render(<Probe enabled={false} />));
    expect(reads).toEqual([]);

    await act(async () => root.render(<Probe enabled />));
    await act(async () => {
      for (let index = 0; index < 12; index += 1) await Promise.resolve();
    });
    expect(reads).toEqual([COMMAND_ID]);
    expect(host.textContent).toBe('settled:final tail\n');
  } finally {
    await act(async () => root.unmount());
    spy.mockRestore();
    host.remove();
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});
