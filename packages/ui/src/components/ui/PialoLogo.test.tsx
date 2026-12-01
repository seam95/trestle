import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nProvider } from '@/lib/i18n';
import { PialoLogo } from './PialoLogo';

const browser = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
  window: browser, document: browser.document, navigator: browser.navigator,
  HTMLElement: browser.HTMLElement, getComputedStyle: browser.getComputedStyle.bind(browser),
  IS_REACT_ACT_ENVIRONMENT: true,
});

let root: Root;
let host: HTMLDivElement;

const render = (element: React.ReactElement) => act(async () => {
  root.render(<I18nProvider>{element}</I18nProvider>);
});

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

test('shows the app icon at the requested size', async () => {
  await render(<PialoLogo width={48} height={48} />);
  const image = host.querySelector('img');
  expect(image?.getAttribute('src')).toBe('/logo-light-512x512.png');
  expect(image?.getAttribute('width')).toBe('48');
  expect(image?.getAttribute('height')).toBe('48');
  expect(image?.getAttribute('alt')?.length).toBeGreaterThan(0);
});
