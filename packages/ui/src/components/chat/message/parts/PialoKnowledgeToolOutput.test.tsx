import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nProvider } from '@/lib/i18n';

import type { KnowledgeEntry, KnowledgeToolOutput } from './knowledgeToolOutput';
import { parseKnowledgeToolOutput } from './knowledgeToolOutput';
import { PialoKnowledgeToolOutput } from './PialoKnowledgeToolOutput';


const browser = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
  window: browser, document: browser.document, navigator: browser.navigator,
  HTMLElement: browser.HTMLElement, getComputedStyle: browser.getComputedStyle.bind(browser),
  IS_REACT_ACT_ENVIRONMENT: true,
});

let root: Root;
let host: HTMLDivElement;

const mount = async (element: React.ReactElement) => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root.render(<I18nProvider>{element}</I18nProvider>); });
};

const buttons = () => Array.from(host.querySelectorAll('button'));
const labelled = (button: HTMLButtonElement) => button.getAttribute('aria-label') ?? button.textContent ?? '';
const click = async (label: string, occurrence = 0) => {
  const target = buttons().filter((button) => labelled(button).includes(label))[occurrence];
  if (!target) throw new Error(`no button labelled ${label}; buttons: ${buttons().map(labelled).join(' | ')}`);
  await act(async () => { target.click(); });
};

type Data = KnowledgeToolOutput['data'];
const envelope = (action: KnowledgeToolOutput['action'], data: Data) => JSON.stringify({ ok: true, action, data }, null, 2);
const plan = (overrides: Partial<KnowledgeEntry> = {}): KnowledgeEntry => ({
  id: 'p1', title: 'Release plan', source: 'personal', createdAt: 1, path: '/project/plans/p1.md', ...overrides,
});
const noop = () => undefined;

beforeEach(async () => {
  await mount(<div />);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe('parseKnowledgeToolOutput', () => {
  test('reads a successful envelope of every action', () => {
    for (const action of ['knowledge.list', 'knowledge.save', 'knowledge.delete', 'knowledge.show'] as const) {
      expect(parseKnowledgeToolOutput(envelope(action, { projectId: 'project-1' }))).toMatchObject({ ok: true, action });
    }
  });

  test('keeps the lists, the saved entry, the warning and the shown plan id', () => {
    const listed = parseKnowledgeToolOutput(envelope('knowledge.list', {
      projectId: 'project-1',
      notes: [{ id: 'n1', body: 'Pinned note' }],
      todos: [{ id: 't1', text: 'Write tests', completed: true }],
      plans: [plan()],
    }));
    expect(listed?.data.todos?.map((todo) => todo.id)).toEqual(['t1']);

    const saved = parseKnowledgeToolOutput(envelope('knowledge.save', { projectId: 'project-1', plan: plan(), warning: 'Add steps' }));
    expect(saved?.data.plan?.path).toBe('/project/plans/p1.md');
    expect(saved?.data.warning).toBe('Add steps');

    const shown = parseKnowledgeToolOutput(envelope('knowledge.show', { projectId: 'project-1', planId: 'p1', shown: true }));
    expect(shown?.data.planId).toBe('p1');
  });

  test('is nothing for text that is not a successful knowledge envelope', () => {
    expect(parseKnowledgeToolOutput('pialo_knowledge failed: Plan not found')).toBeNull();
    expect(parseKnowledgeToolOutput(JSON.stringify({ ok: false, action: 'knowledge.show', error: 'gone' }))).toBeNull();
    expect(parseKnowledgeToolOutput(JSON.stringify({ ok: true, action: 'schedule.list', data: {} }))).toBeNull();
    expect(parseKnowledgeToolOutput(JSON.stringify({ ok: true, action: 'knowledge.list', data: 'not a record' }))).toBeNull();
    expect(parseKnowledgeToolOutput(JSON.stringify({ ok: true, data: {} }))).toBeNull();
    expect(parseKnowledgeToolOutput('')).toBeNull();
  });
});

describe('PialoKnowledgeToolOutput', () => {
  test('lists notes, todos with their state and plans, and opens a plan from its row', async () => {
    const opened: string[] = [];
    await mount(
      <PialoKnowledgeToolOutput
        output={parseKnowledgeToolOutput(envelope('knowledge.list', {
          projectId: 'project-1',
          notes: [{ id: 'n1', body: 'Pinned note' }],
          todos: [{ id: 't1', text: 'Write tests', completed: true }, { id: 't2', text: 'Ship it', completed: false }],
          plans: [plan(), plan({ id: 'p2', title: 'Follow-up', source: 'shared', path: '/repo/.pialo/plans/p2.md' })],
        }))!}
        onOpenPlan={(planId) => opened.push(planId)}
        onOpenPanel={noop}
      />,
    );

    expect(host.textContent).toContain('Pinned note');
    expect(host.textContent).toContain('Write tests');
    expect(host.textContent).toContain('Ship it');
    expect(host.textContent).toContain('Release plan');
    expect(host.textContent).toContain('Follow-up');
    expect(host.querySelectorAll('[data-knowledge-todo-done="true"]').length).toBe(1);
    expect(buttons().filter((button) => labelled(button) === 'Open plan').length).toBe(2);
    await click('Open plan', 1);

    expect(opened).toEqual(['p2']);
  });

  test('says nothing about a list that came back empty for one kind', async () => {
    await mount(
      <PialoKnowledgeToolOutput
        output={parseKnowledgeToolOutput(envelope('knowledge.list', { projectId: 'project-1', todos: [{ id: 't1', text: 'Only todos', completed: false }] }))!}
        onOpenPlan={noop}
        onOpenPanel={noop}
      />,
    );

    expect(host.textContent).toContain('Only todos');
    expect(host.textContent).not.toContain('Plans');
  });

  test('says the project has no knowledge yet when a list comes back empty', async () => {
    await mount(
      <PialoKnowledgeToolOutput
        output={parseKnowledgeToolOutput(envelope('knowledge.list', { projectId: 'project-1', notes: [], todos: [], plans: [] }))!}
        onOpenPlan={noop}
        onOpenPanel={noop}
      />,
    );

    expect(host.textContent).toContain('This project has no notes, todos or plans yet.');
  });

  test('shows a saved plan with the step-checklist warning and a button that opens it', async () => {
    const opened: string[] = [];
    await mount(
      <PialoKnowledgeToolOutput
        output={parseKnowledgeToolOutput(envelope('knowledge.save', {
          projectId: 'project-1', plan: plan(), warning: 'The plan has no `## Steps` checklist yet.',
        }))!}
        onOpenPlan={(planId) => opened.push(planId)}
        onOpenPanel={noop}
      />,
    );

    expect(host.textContent).toContain('Release plan');
    expect(host.textContent).toContain('## Steps');
    await click('Open plan');
    expect(opened).toEqual(['p1']);
  });

  test('names a saved note or todo and offers no plan to open', async () => {
    await mount(
      <PialoKnowledgeToolOutput
        output={parseKnowledgeToolOutput(envelope('knowledge.save', { projectId: 'project-1', todo: { id: 't9', text: 'Add retry tests', completed: false, createdAt: 1 } }))!}
        onOpenPlan={noop}
        onOpenPanel={noop}
      />,
    );

    expect(host.textContent).toContain('Add retry tests');
    expect(buttons().some((button) => labelled(button) === 'Open plan')).toBe(false);
  });

  test('keeps the plan button off the first row, where the JSON switch bar sits', async () => {
    await mount(
      <PialoKnowledgeToolOutput
        output={parseKnowledgeToolOutput(envelope('knowledge.show', { projectId: 'project-1', planId: 'p1', shown: true }))!}
        onOpenPlan={noop}
        onOpenPanel={noop}
      />,
    );

    const button = buttons().find((node) => labelled(node) === 'Open plan');
    const firstLine = Array.from(host.querySelectorAll('.typography-meta')).find((node) => (node.textContent ?? '').includes('The plan is open'));
    expect(button).toBeDefined();
    expect(firstLine).toBeDefined();
    expect(firstLine?.contains(button ?? null)).toBe(false);
    expect(host.textContent?.indexOf('Open plan') ?? -1).toBeLessThan(host.textContent?.indexOf('The plan is open') ?? -1);
  });

  test('says that a plan was shown or an entry was deleted, and opens the panel', async () => {
    const openedPanel: number[] = [];
    await mount(
      <PialoKnowledgeToolOutput
        output={parseKnowledgeToolOutput(envelope('knowledge.show', { projectId: 'project-1', planId: 'p1', shown: true }))!}
        onOpenPlan={noop}
        onOpenPanel={() => openedPanel.push(1)}
      />,
    );
    expect(host.textContent).toContain('The plan is open in the project panel.');
    await click('Project knowledge');
    expect(openedPanel.length).toBe(1);

    await act(async () => root.unmount());
    host.remove();
    await mount(
      <PialoKnowledgeToolOutput
        output={parseKnowledgeToolOutput(envelope('knowledge.delete', { projectId: 'project-1', deleted: true }))!}
        onOpenPlan={noop}
        onOpenPanel={() => openedPanel.push(1)}
      />,
    );
    expect(host.textContent).toContain('Deleted from project knowledge.');
  });
});
