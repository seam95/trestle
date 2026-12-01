import assert from 'node:assert/strict';
import test from 'node:test';

import { shouldBlockPreviewFrameNavigation } from './preview-frame-navigation.mjs';

const origin = 'http://localhost:3902';
const isAppOrigin = (url) => new URL(url).origin === origin;
const mainFrame = {};
const blank = { url: '', parent: mainFrame };
const preview = { url: `${origin}/root/api/fs/preview/grant-a/index.html`, parent: mainFrame };
const blocked = (frame, initiator, url) => shouldBlockPreviewFrameNavigation({
  isMainFrame: false, frameOrigin: 'null', mainFrame, frame, initiator, url, isAppOrigin,
});

test('the app can open a preview or PDF and reload a preview after a file save', () => {
  assert.equal(blocked(blank, mainFrame, preview.url), false);
  assert.equal(blocked(blank, mainFrame, `${origin}/root/api/fs/raw?path=/tmp/sample.pdf`), false);
  assert.equal(blocked(preview, mainFrame, `${origin}/root/api/fs/preview/grant-b/index.html`), false);
  assert.equal(blocked(preview, mainFrame, `${origin}/root/api/fs/raw?path=/tmp/sample.pdf`), true);
});

test('a preview can follow links within its own grant', () => {
  assert.equal(blocked(preview, preview, `${origin}/root/api/fs/preview/grant-a/about.html`), false);
  assert.equal(blocked(preview, preview, `${origin}/root/api/fs/preview/grant-b/about.html`), true);
  assert.equal(blocked(preview, preview, `${origin}/api/fs/preview/grant-a/about.html`), true);
  assert.equal(blocked(preview, preview, 'https://example.test/fixture'), true);
  assert.equal(blocked(preview, preview, `${origin}/api/session`), true);
});

test('empty nested or detached frames cannot claim the app preview exception', () => {
  assert.equal(blocked(blank, blank, preview.url), true);
  assert.equal(blocked({ url: '', parent: preview }, mainFrame, preview.url), true);
  assert.equal(blocked({ get url() { throw new Error('detached'); } }, mainFrame, preview.url), true);
  assert.equal(blocked(blank, mainFrame, `${origin}/api/guests/demo/index.html`), true);
  assert.equal(blocked(blank, mainFrame, 'about:srcdoc'), false);
});
