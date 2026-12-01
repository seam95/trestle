import { describe, expect, test } from 'bun:test';

import { buildPiSubagentTabDedupeKey } from '@/components/chat/subagents/panel';
import {
  arePiSubagentTabMetaMapsEqual,
  areTitleMapsEqual,
  buildPiSubagentTabMetaMap,
  buildSessionTitleMap,
  EMPTY_PI_SUBAGENT_TAB_META_MAP,
  EMPTY_SESSION_TITLE_MAP,
  piSubagentTabLabel,
} from './contextPanelSessionTitles';

const state = (...session: Array<{ id: string; title?: string | null; updated?: number }>) => ({
  session: session.map(({ updated, ...rest }) => ({ ...rest, time: updated === undefined ? undefined : { updated } })),
});

describe('context panel session titles', () => {
  test('reads a chat tab title from whichever live directory holds the session', () => {
    const titles = buildSessionTitleMap(
      [state({ id: 'ses_a', title: 'Main chat' }), state({ id: 'ses_b', title: 'Other project' })],
      ['ses_a', 'ses_b'],
    );

    expect(titles.get('ses_a')).toBe('Main chat');
    expect(titles.get('ses_b')).toBe('Other project');
  });

  test('follows a rename and leaves a session without a title to its fallback', () => {
    const states = [state({ id: 'ses_a', title: 'Main chat' }), state({ id: 'ses_b', title: '  ' }, { id: 'ses_c', title: 'Not a tab' })];
    const before = buildSessionTitleMap(states, ['ses_a', 'ses_b']);
    const after = buildSessionTitleMap([states[0]!, state({ id: 'ses_b', title: 'Renamed' })], ['ses_a', 'ses_b']);

    expect(before.has('ses_b')).toBe(false);
    expect(before.has('ses_c')).toBe(false);
    expect(after.get('ses_b')).toBe('Renamed');
    expect(areTitleMapsEqual(before, after)).toBe(false);
    expect(areTitleMapsEqual(before, buildSessionTitleMap(states, ['ses_a', 'ses_b']))).toBe(true);
  });

  test('prefers the most recently updated copy when a session sits in two stores', () => {
    const titles = buildSessionTitleMap(
      [state({ id: 'ses_w', title: 'Stale copy', updated: 1 }), state({ id: 'ses_w', title: 'Fresh copy', updated: 2 })],
      ['ses_w'],
    );
    const reversed = buildSessionTitleMap(
      [state({ id: 'ses_w', title: 'Fresh copy', updated: 2 }), state({ id: 'ses_w', title: 'Stale copy', updated: 1 })],
      ['ses_w'],
    );

    expect(titles.get('ses_w')).toBe('Fresh copy');
    expect(reversed.get('ses_w')).toBe('Fresh copy');
  });

  test('returns the shared empty map when nothing is wanted or found', () => {
    expect(buildSessionTitleMap([state({ id: 'ses_a', title: 'Main chat' })], [])).toBe(EMPTY_SESSION_TITLE_MAP);
    expect(buildSessionTitleMap([state({ id: 'ses_a', title: 'Main chat' })], ['ses_missing'])).toBe(EMPTY_SESSION_TITLE_MAP);
  });
});

const piTab = (sessionId: string, childSessionId: string) => ({ dedupeKey: buildPiSubagentTabDedupeKey(sessionId, childSessionId) });

const piSummary = (childSessionId: string, description: string, status: 'running' | 'completed' = 'running') => ({
  childSessionId,
  description,
  status,
});

describe('context panel Pi subagent tab metadata', () => {
  test('maps each tab to its own parent session summary', () => {
    const tabs = [piTab('ses_a', 'child_1'), piTab('ses_b', 'child_2')];
    const bySession = {
      ses_a: { subagents: [piSummary('child_1', 'Explore auth')] },
      ses_b: { subagents: [piSummary('child_2', 'Write tests', 'completed')] },
    };

    const meta = buildPiSubagentTabMetaMap(tabs, bySession);

    expect(meta.get(tabs[0]!.dedupeKey)).toEqual({ title: 'Explore auth', status: 'running' });
    expect(meta.get(tabs[1]!.dedupeKey)).toEqual({ title: 'Write tests', status: 'completed' });
  });

  test('follows a live description change and an equal store state stays equal', () => {
    const tab = piTab('ses_a', 'child_1');
    const before = buildPiSubagentTabMetaMap([tab], { ses_a: { subagents: [piSummary('child_1', 'Explore auth')] } });
    const same = buildPiSubagentTabMetaMap([tab], { ses_a: { subagents: [piSummary('child_1', 'Explore auth')] } });
    const renamed = buildPiSubagentTabMetaMap([tab], { ses_a: { subagents: [piSummary('child_1', 'Explore login')] } });

    expect(arePiSubagentTabMetaMapsEqual(before, same)).toBe(true);
    expect(arePiSubagentTabMetaMapsEqual(before, renamed)).toBe(false);
    expect(renamed.get(tab.dedupeKey)?.title).toBe('Explore login');
  });

  test('reports a status change', () => {
    const tab = piTab('ses_a', 'child_1');
    const running = buildPiSubagentTabMetaMap([tab], { ses_a: { subagents: [piSummary('child_1', 'Explore auth')] } });
    const completed = buildPiSubagentTabMetaMap([tab], { ses_a: { subagents: [piSummary('child_1', 'Explore auth', 'completed')] } });

    expect(arePiSubagentTabMetaMapsEqual(running, completed)).toBe(false);
    expect(completed.get(tab.dedupeKey)?.status).toBe('completed');
  });

  test('returns the shared empty map when no tab is a loaded Pi subagent', () => {
    expect(buildPiSubagentTabMetaMap([], {})).toBe(EMPTY_PI_SUBAGENT_TAB_META_MAP);
    expect(buildPiSubagentTabMetaMap([{ dedupeKey: 'session:ses_a' }], {})).toBe(EMPTY_PI_SUBAGENT_TAB_META_MAP);
    expect(buildPiSubagentTabMetaMap([piTab('ses_a', 'child_1')], {})).toBe(EMPTY_PI_SUBAGENT_TAB_META_MAP);
    expect(buildPiSubagentTabMetaMap([piTab('ses_a', 'child_1')], { ses_a: { subagents: [] } })).toBe(EMPTY_PI_SUBAGENT_TAB_META_MAP);
  });
});

const metaOf = (title: string) => new Map([[buildPiSubagentTabDedupeKey('ses_a', 'child_1'), { title, status: 'running' as const }]]);

describe('Pi subagent tab labels', () => {
  test('prefers the live description over the stored labels', () => {
    const tab = { dedupeKey: buildPiSubagentTabDedupeKey('ses_a', 'child_1'), label: 'Stored label', sessionTitleFallback: 'Stored fallback' };
    expect(piSubagentTabLabel(tab, metaOf('Live title'), 'Subagent')).toBe('Live title');
  });

  test('falls back to the stored fallback, then the label, then the untitled text', () => {
    const key = buildPiSubagentTabDedupeKey('ses_a', 'child_1');
    expect(piSubagentTabLabel({ dedupeKey: key, label: 'Label', sessionTitleFallback: 'Fallback' }, new Map(), 'Subagent')).toBe('Fallback');
    expect(piSubagentTabLabel({ dedupeKey: key, label: 'Label', sessionTitleFallback: '  ' }, new Map(), 'Subagent')).toBe('Label');
    expect(piSubagentTabLabel({ dedupeKey: key, label: null, sessionTitleFallback: null }, new Map(), 'Subagent')).toBe('Subagent');
  });

  test('leaves ordinary session and file tabs to the caller', () => {
    expect(piSubagentTabLabel({ dedupeKey: 'session:ses_a', label: 'Chat' }, new Map(), 'Subagent')).toBeNull();
    expect(piSubagentTabLabel({ dedupeKey: 'file:/repo/a.ts', label: null }, new Map(), 'Subagent')).toBeNull();
  });
});
