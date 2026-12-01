import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

import { CdpClient, createPageTarget, launchChrome, reservePort, resolveChrome, wait } from './cdp.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let chrome;
try {
  chrome = resolveChrome(process.env.PIALO_TEST_CHROME);
} catch (error) {
  if (process.env.PIALO_TEST_CHROME) throw error;
}

test('canceling the fork dialog exit transition releases the page', {
  skip: !chrome && 'Set PIALO_TEST_CHROME to run the browser regression',
  timeout: 60_000,
}, async () => {
  mkdirSync(path.join(repo, 'tmp'), { recursive: true });
  const fixture = mkdtempSync(path.join(repo, 'tmp/dialog-close-'));
  writeFileSync(path.join(fixture, 'index.html'), '<!doctype html><html><body><div id="root"></div><script type="module" src="/fixture.tsx"></script></body></html>');
  writeFileSync(path.join(fixture, 'fixture.tsx'), `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { ForkMessageDialog } from '@/components/chat/message/body/ForkMessageDialog';
    import { I18nProvider } from '@/lib/i18n';
    import '@/index.css';

    function Fixture() {
      const [open, setOpen] = React.useState(false);
      return <I18nProvider>
        <button id="open-fork" onClick={() => setOpen(true)}>Open fork dialog</button>
        <ForkMessageDialog open={open} onOpenChange={setOpen} initialTitle="Example" onConfirm={() => {}} />
        <style>{'[data-slot="dialog-content"][data-ending-style] { transition-duration: 30s !important; }'}</style>
      </I18nProvider>;
    }

    createRoot(document.getElementById('root')).render(<Fixture />);
  `);

  let server;
  let browser;
  let client;
  try {
    server = await createServer({
      configFile: false, root: fixture, cacheDir: path.join(fixture, '.vite'), logLevel: 'error',
      css: { postcss: repo },
      resolve: { alias: { '@': path.join(repo, 'packages/ui/src') } },
      optimizeDeps: { noDiscovery: true, include: ['@base-ui/react/dialog', 'react', 'react/jsx-dev-runtime', 'react/jsx-runtime', 'react-dom', 'react-dom/client', 'clsx', 'tailwind-merge'] },
      server: { host: 'localhost', port: 0, fs: { allow: [repo] } },
    });
    await server.listen();
    const port = await reservePort();
    browser = launchChrome({ chrome, port, profileDir: path.join(fixture, 'profile'), headless: true, extraArgs: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const target = await createPageTarget(port);
    client = new CdpClient(target.webSocketDebuggerUrl);
    await client.connect();
    const pageErrors = [];
    client.on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
      pageErrors.push(exceptionDetails?.exception?.description ?? exceptionDetails?.text);
    });
    await client.send('Runtime.enable');
    await client.send('Page.navigate', { url: server.resolvedUrls.local[0] });

    const evaluate = async (expression) => {
      const result = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description ?? result.exceptionDetails?.text);
      return result.result.value;
    };
    const until = async (expression) => {
      const deadline = Date.now() + 12_000;
      while (Date.now() < deadline) {
        assert.deepEqual(pageErrors, []);
        if (await evaluate(expression)) return;
        await wait(25);
      }
      assert.fail(`Timed out waiting for ${expression}`);
    };
    const popup = "document.querySelector('[data-slot=dialog-content]')";
    const blocker = "document.querySelector('[data-slot=dialog-overlay]')";
    const trigger = "document.getElementById('open-fork')";

    await until(`!!${trigger}`);
    await evaluate(`${trigger}.click()`);
    await until(`${popup}?.hasAttribute('data-open') && getComputedStyle(${popup}).opacity === '1'`);
    assert.equal(await evaluate(`(() => {const r = ${trigger}.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width/2, r.y + r.height/2) === ${blocker};})()`), true);
    await evaluate(`[...${popup}.querySelectorAll('button')].find(button => button.textContent.trim() === 'Cancel').click()`);
    await until(`${popup}?.hasAttribute('data-ending-style') && ${popup}.getAnimations().length > 0`);
    await evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
      const animations = ${popup}.getAnimations();
      for (const animation of animations) animation.cancel();
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    })))`);

    assert.equal(await evaluate(`!!${blocker}`), false, 'transparent backdrop remains mounted');
    assert.equal(await evaluate(`!!${popup}`), false, 'dialog remains mounted');
    assert.equal(await evaluate(`(() => {const r = ${trigger}.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width/2, r.y + r.height/2) === ${trigger};})()`), true);
  } finally {
    client?.close();
    if (browser && browser.exitCode === null) {
      const exited = once(browser, 'exit');
      browser.kill('SIGTERM');
      await Promise.race([exited, wait(3_000)]);
      if (browser.exitCode === null) browser.kill('SIGKILL');
    }
    await server?.close();
    rmSync(fixture, { recursive: true, force: true });
  }
});
