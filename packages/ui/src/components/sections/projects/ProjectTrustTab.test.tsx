import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { ProjectTrustSummary } from '@pialo/contracts';

const summaryOf = (overrides: Partial<ProjectTrustSummary> = {}): ProjectTrustSummary => ({
  directory: '/repo/alpha',
  piResourceTrust: 'untrusted',
  trusted: true,
  acknowledgedSkills: [],
  pendingPiResources: [],
  pendingAliasSkills: [],
  deferred: false,
  ...overrides,
});

describe('ProjectTrustTab', () => {
  let dom: Window;
  let root: Root | undefined;
  const globals = new Map<string, PropertyDescriptor | undefined>();
  const spies: Array<{ mockRestore: () => void }> = [];
  let restoreStores = () => {};

  beforeEach(() => {
    dom = new Window({ url: 'http://localhost/' });
    const values = {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      localStorage: dom.localStorage,
      Node: dom.Node,
      Element: dom.Element,
      HTMLElement: dom.HTMLElement,
      HTMLInputElement: dom.HTMLInputElement,
      Event: dom.Event,
      CustomEvent: dom.CustomEvent,
      MouseEvent: dom.MouseEvent,
      PointerEvent: dom.PointerEvent,
      MutationObserver: dom.MutationObserver,
      ResizeObserver: dom.ResizeObserver,
      getComputedStyle: dom.getComputedStyle.bind(dom),
      requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
      cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [key, value] of Object.entries(values)) {
      globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
  });

  afterEach(async () => {
    const mounted = root;
    if (mounted) await act(async () => { mounted.unmount(); });
    root = undefined;
    for (const spy of spies.splice(0)) spy.mockRestore();
    restoreStores();
    await dom.happyDOM.close();
    for (const [key, value] of globals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
    }
    globals.clear();
  });

  const render = async (directory: string) => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { useUIStore } = await import('@/stores/useUIStore');
    const { ProjectTrustTab } = await import('./ProjectTrustTab');

    const initialUI = useUIStore.getState();
    restoreStores = () => useUIStore.setState(initialUI, true);

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProjectTrustTab directory={directory} />
        </I18nProvider>,
      );
    });
    return container;
  };

  const rerender = async (directory: string) => {
    const { I18nProvider } = await import('@/lib/i18n');
    const { ProjectTrustTab } = await import('./ProjectTrustTab');
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProjectTrustTab directory={directory} />
        </I18nProvider>,
      );
    });
  };

  const settle = async () => {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  const button = (container: HTMLElement, text: string): HTMLButtonElement => {
    const found = Array.from(container.querySelectorAll('button')).find((entry) => entry.textContent?.trim() === text);
    if (!found) throw new Error(`Missing button: ${text}`);
    return found;
  };

  const spyClient = async () => {
    const { piClient } = await import('@/lib/pi/client');
    const projectTrustSummary = spyOn(piClient, 'projectTrustSummary');
    const setPiResourceTrust = spyOn(piClient, 'setPiResourceTrust');
    const setAliasSkillTrust = spyOn(piClient, 'setAliasSkillTrust');
    const acknowledgeAliasSkills = spyOn(piClient, 'acknowledgeAliasSkills');
    spies.push(projectTrustSummary, setPiResourceTrust, setAliasSkillTrust, acknowledgeAliasSkills);
    return { piClient, projectTrustSummary, setPiResourceTrust, setAliasSkillTrust, acknowledgeAliasSkills };
  };

  test('grants and revokes .pi resource trust for the selected project', async () => {
    const client = await spyClient();
    client.projectTrustSummary.mockResolvedValue(summaryOf({ pendingPiResources: ['settings.json', 'skills/demo'] }));
    client.setPiResourceTrust.mockResolvedValue(summaryOf({ piResourceTrust: 'granted', pendingPiResources: [] }));

    const container = await render('/repo/alpha');
    await settle();
    expect(container.textContent).toContain('Waiting for trust: settings.json, skills/demo');
    await act(async () => { button(container, 'Grant trust').click(); });
    await settle();
    expect(client.setPiResourceTrust.mock.calls[0]).toEqual(['/repo/alpha', 'granted']);
    expect(container.textContent).toContain('Trusted');
    expect(container.textContent).not.toContain('Waiting for trust');

    await act(async () => { button(container, 'Revoke trust').click(); });
    await settle();
    expect(client.setPiResourceTrust.mock.calls.at(-1)).toEqual(['/repo/alpha', 'untrusted']);
  });

  test('toggles alias skill trust and acknowledges single or all pending alias skills', async () => {
    const client = await spyClient();
    const pending = summaryOf({ pendingAliasSkills: ['one', 'two'] });
    client.projectTrustSummary.mockResolvedValue(pending);
    client.setAliasSkillTrust.mockResolvedValue(pending);
    client.acknowledgeAliasSkills.mockResolvedValue(pending);

    const container = await render('/repo/alpha');
    await settle();
    const toggle = container.querySelector<HTMLButtonElement>('[role="switch"]');
    if (!toggle) throw new Error('Missing alias trust switch');
    await act(async () => { toggle.click(); });
    await settle();
    expect(client.setAliasSkillTrust.mock.calls[0]).toEqual(['/repo/alpha', false]);

    await act(async () => { button(container, 'one').click(); });
    await settle();
    expect(client.acknowledgeAliasSkills.mock.calls[0]).toEqual(['/repo/alpha', ['one']]);

    await act(async () => { button(container, 'Acknowledge all').click(); });
    await settle();
    expect(client.acknowledgeAliasSkills.mock.calls.at(-1)).toEqual(['/repo/alpha', ['one', 'two']]);
  });

  test('ignores stale trust responses after switching directories', async () => {
    const client = await spyClient();
    let resolveAlpha: (value: ProjectTrustSummary) => void = () => {};
    const alpha = new Promise<ProjectTrustSummary>((resolve) => { resolveAlpha = resolve; });
    client.projectTrustSummary.mockImplementation((directory: string) => (
      directory === '/repo/alpha'
        ? alpha
        : Promise.resolve(summaryOf({ directory: '/repo/beta', piResourceTrust: 'granted' }))
    ));

    const container = await render('/repo/alpha');
    await rerender('/repo/beta');
    await settle();
    expect(container.textContent).toContain('Trusted');

    await act(async () => {
      resolveAlpha(summaryOf({ directory: '/repo/alpha', pendingPiResources: ['settings.json'] }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.textContent).toContain('Trusted');
    expect(container.textContent).not.toContain('Waiting for trust');
  });

  test('keeps the previous summary and shows the error when a mutation fails', async () => {
    const client = await spyClient();
    client.projectTrustSummary.mockResolvedValue(summaryOf({ pendingPiResources: ['settings.json'] }));
    client.setPiResourceTrust.mockRejectedValue(new Error('permission denied'));

    const container = await render('/repo/alpha');
    await settle();
    await act(async () => { button(container, 'Grant trust').click(); });
    await settle();
    expect(container.textContent).toContain('Waiting for trust: settings.json');
    expect(container.textContent).toContain('permission denied');
  });
});

describe('ProjectTrustBanner', () => {
  let dom: Window;
  let root: Root | undefined;
  const globals = new Map<string, PropertyDescriptor | undefined>();
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    dom = new Window({ url: 'http://localhost/' });
    const values = {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      localStorage: dom.localStorage,
      Node: dom.Node,
      Element: dom.Element,
      HTMLElement: dom.HTMLElement,
      HTMLInputElement: dom.HTMLInputElement,
      Event: dom.Event,
      CustomEvent: dom.CustomEvent,
      MouseEvent: dom.MouseEvent,
      PointerEvent: dom.PointerEvent,
      MutationObserver: dom.MutationObserver,
      ResizeObserver: dom.ResizeObserver,
      getComputedStyle: dom.getComputedStyle.bind(dom),
      requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
      cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [key, value] of Object.entries(values)) {
      globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
  });

  afterEach(async () => {
    const mounted = root;
    if (mounted) await act(async () => { mounted.unmount(); });
    root = undefined;
    for (const spy of spies.splice(0)) spy.mockRestore();
    await dom.happyDOM.close();
    for (const [key, value] of globals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
    }
    globals.clear();
  });

  test('omits the no-pending-.pi phrase when only alias skills are pending and hides when empty', async () => {
    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { piClient } = await import('@/lib/pi/client');
    const { ProjectTrustBanner } = await import('./ProjectTrustBanner');

    let summary = summaryOf({ pendingAliasSkills: ['helper'] });
    const spy = spyOn(piClient, 'projectTrustSummary').mockImplementation(async () => summary);
    spies.push(spy);

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProjectTrustBanner directory="/repo/alpha" />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.textContent).toContain('Alias skills: helper');
    expect(container.textContent).not.toContain('No `.pi` resources are pending');
    expect(container.textContent).not.toContain('Open MCP settings');

    summary = summaryOf();
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ProjectTrustBanner directory="/repo/beta" />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.textContent).toBe('');
  });
});
