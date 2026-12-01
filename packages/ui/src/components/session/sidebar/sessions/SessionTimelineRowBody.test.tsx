import { afterEach, beforeEach, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import { SessionTimelineRowBody } from './SessionTimelineRowBody';
import { MobileTwoLineLayout } from '@/apps/mobileSidebar/mobileRowParts';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { compile } from 'tailwindcss';
import { resolveSessionRowActionLayout } from './sessionRowLayout';

let browser: Window;
let root: Root;
const descriptors = new Map<string, PropertyDescriptor | undefined>();
beforeEach(() => {
  browser = new Window({ url: 'http://localhost' });
  for (const [key, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator, HTMLElement: browser.HTMLElement, Element: browser.Element, IS_REACT_ACT_ENVIRONMENT: true })) {
    descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true });
  }
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  await browser.happyDOM.close();
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const title = 'درخواست پاسخ فارسی با React';

const project = { id: 'project-a', icon: null, color: null, iconImage: null, iconBackground: null };

const renderRow = (compact: boolean, withProject = false, overrides: Partial<React.ComponentProps<typeof SessionTimelineRowBody>> = {}) => root.render(<SessionTimelineRowBody
  compact={compact}
  project={withProject ? project : null}
  projectLabel={withProject ? 'pialo' : null}
  title={title}
  titleClassName=""
  branchLabel={null}
  statusDot={null}
  pinnedMarker={null}
  timeSlot="1m"
  directoryIndicator={null}
  zombieIndicator={null}
  hideMetaOnHoverClass=""
  {...overrides}
/>);

test('an empty detailed line disappears and returns when metadata arrives', async () => {
  await act(async () => renderRow(false));
  expect(document.querySelector('.h-4')).toBeNull();
  for (const overrides of [
    { branchLabel: 'main' },
    { zombieIndicator: <span>Streaming status</span> },
    { leadToggle: <button>Expand</button> },
  ]) {
    await act(async () => renderRow(false, false, overrides));
    expect(document.querySelector('.h-4')).not.toBeNull();
    await act(async () => renderRow(false));
    expect(document.querySelector('.h-4')).toBeNull();
  }
  await act(async () => renderRow(false, true));
  expect(document.querySelector('div.h-4')).not.toBeNull();
});

test('covered row metadata stays invisible while its menu is open and returns when closed', async () => {
  const utilities = await compile('@tailwind utilities;');
  const stylesheet = document.createElement('style');
  document.head.append(stylesheet);
  for (const open of [false, true, false]) {
    const layout = resolveSessionRowActionLayout({
      alwaysShowActions: false, archivedBucket: false,
      mobileVariant: false, canPin: true, isSessionMenuOpen: open,
    });
    stylesheet.textContent = utilities.build(layout.coveredMetaFadeClass.split(' '));
    await act(async () => renderRow(true, false, {
      timeSlot: <span data-duration>1m</span>,
      hideMetaOnHoverClass: layout.coveredMetaFadeClass,
    }));
    const duration = document.querySelector('[data-duration]');
    expect(duration).not.toBeNull();
    let opacity = 1;
    for (let node = duration; node; node = node.parentElement) {
      const value = window.getComputedStyle(node).opacity || '1';
      opacity *= parseFloat(value) / (value.endsWith('%') ? 100 : 1);
    }
    expect(opacity).toBe(open ? 0 : 1);
  }
});

test('a branch name opens its line without an icon, and the chevron sits over it on hover', async () => {
  const toggle = <button data-toggle>Expand</button>;
  for (const withProject of [false, true]) {
    await act(async () => renderRow(false, withProject, { branchLabel: 'main' }));
    expect(document.querySelector('[href="#tr-git-branch"]')).toBeNull();
  }
  // Pointer layouts: the chevron overlays the name's start, which fades under it.
  await act(async () => renderRow(false, false, { branchLabel: 'main', leadToggle: toggle, leadMaskClassName: 'mask-on-hover' }));
  const name = Array.from(document.querySelectorAll('span')).find((node) => node.textContent === 'main');
  expect(name?.className).toContain('mask-on-hover');
  expect(document.querySelector('[data-toggle]')?.parentElement?.className).toContain('absolute');
  // Touch layouts show the chevron always, so it takes its own place before the name.
  await act(async () => renderRow(false, false, { branchLabel: 'main', leadToggle: toggle }));
  expect(Array.from(document.querySelectorAll('span')).find((node) => node.textContent === 'main')?.className).not.toContain('mask-on-hover');
  expect(document.querySelector('[data-toggle]')?.parentElement?.className).not.toContain('absolute');
});

test('a zone row prints its project name once there are several projects, and the name gives way before the branch', async () => {
  const records = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `project-${index}`, path: `/work/p${index}` }));
  const setProjects = (count: number) => act(async () => useProjectsStore.setState({ projects: records(count) }));
  const secondLine = () => document.querySelector('div.h-4');
  const named = { ...project, label: 'pialo-website' };
  try {
    // One project: its icon alone, which speaks the name.
    await setProjects(1);
    await act(async () => renderRow(false, true, { project: named, branchLabel: 'main' }));
    expect(secondLine()?.textContent).toBe('main');
    expect(secondLine()?.querySelector('[aria-label="pialo"]')).not.toBeNull();

    // Several: the name, a dot, the branch; the icon no longer repeats the name.
    await setProjects(2);
    await act(async () => renderRow(false, true, { project: named, branchLabel: 'main' }));
    expect(secondLine()?.textContent).toBe('pialo-website·main');
    expect(secondLine()?.querySelector('[aria-label="pialo"]')).toBeNull();
    const name = Array.from(secondLine()?.querySelectorAll('span') ?? []).find((node) => node.textContent === 'pialo-website');
    expect(name?.className).toContain('shrink-[999]');
    expect(name?.className).toContain('min-w-16');

    // A short name stays whole, and falls back to the folder's name.
    await act(async () => renderRow(false, true, { project: { ...project, path: '/work/akm' }, branchLabel: 'main' }));
    expect(secondLine()?.textContent).toBe('akm·main');
    expect(Array.from(secondLine()?.querySelectorAll('span') ?? []).find((node) => node.textContent === 'akm')?.className).toContain('shrink-0');

    // No dot with nothing after the name, or before what brings its own icon.
    await act(async () => renderRow(false, true, { project: named }));
    expect(secondLine()?.textContent).toBe('pialo-website');
    await act(async () => renderRow(false, true, { project: named, branchLabel: 'Fix login' }));
    expect(secondLine()?.textContent).toBe('pialo-website·Fix login');

    // Under its project header a row names no project.
    await act(async () => renderRow(false, false, { branchLabel: 'main' }));
    expect(secondLine()?.textContent).toBe('main');
  } finally {
    await setProjects(0);
  }
});

test('the phone omits an empty line but keeps metadata and its expansion control', async () => {
  for (const [secondLine, chevron, visible] of [
    [null, null, false],
    [<span>Goal and linked task</span>, null, true],
    [null, <button>Expand</button>, true],
  ] as const) {
    await act(async () => root.render(<MobileTwoLineLayout
      indent={12}
      firstLine={title}
      secondLine={secondLine}
      chevron={chevron}
    />));
    expect(document.querySelector('span.h-4') !== null).toBe(visible);
    expect(document.querySelector('.min-h-9')).not.toBeNull();
  }
});

// A truncated title in an LTR box clips an RTL title's beginning, because its
// first word sits at the right edge. dir=auto lets the title own its direction.
for (const [compact, withProject] of [[true, false], [false, false], [false, true]] as const) {
  test(`the title resolves its own direction (compact: ${compact}, project: ${withProject})`, async () => {
    await act(async () => renderRow(compact, withProject));
    // The innermost box holding the title is the one that truncates it.
    const element = Array.from(document.querySelectorAll('div')).reverse().find((node) => node.textContent === title);
    expect(element?.getAttribute('dir')).toBe('auto');
  });
}
