import { spawn } from 'node:child_process';
import fs from 'node:fs';

import { WebSocket } from 'ws';

export async function launchChrome(url, deps) {
  const { freePort, httpRequest, socketMessages, waitFor, delay, children, profilePath } = deps;
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean);
  const executable = candidates.find((candidate) => fs.existsSync(candidate));
  if (!executable) return null;
  const debugPort = await freePort();
  const child = spawn(executable, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--lang=en-US',
    '--disable-features=MacAppCodeSignClone',
    `--user-data-dir=${profilePath}-${debugPort}`,
    `--remote-debugging-port=${debugPort}`,
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  children.add(child);
  child.once('exit', () => children.delete(child));
  const version = await waitFor(async () => {
    const response = await httpRequest(debugPort, '/json/version');
    return response.status === 200 ? JSON.parse(response.body.toString('utf8')) : null;
  }, 'chrome devtools');
  const cdp = new WebSocket(version.webSocketDebuggerUrl);
  children.add(cdp);
  cdp.once('close', () => children.delete(cdp));
  if (cdp.readyState !== WebSocket.OPEN) {
    await new Promise((resolve, reject) => {
      cdp.once('open', resolve);
      cdp.once('error', reject);
    });
  }
  const frames = socketMessages(cdp);
  let id = 0;
  const send = async (method, params = {}) => {
    const current = ++id;
    cdp.send(JSON.stringify({ id: current, method, params }));
    for (;;) {
      const frame = await frames.next();
      if (frame.id === current) {
        if (frame.error) throw new Error(`${method}: ${frame.error.message}`);
        return frame.result;
      }
    }
  };
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const attached = await send('Target.attachToTarget', { targetId, flatten: true });
  const sessionId = attached.sessionId;
  const sessionCommand = (method, params = {}) => new Promise((resolve, reject) => {
    const current = ++id;
    const timer = setTimeout(() => {
      cdp.off('message', listener);
      reject(new Error(`${method} timed out`));
    }, 20_000);
    const listener = (data) => {
      const frame = JSON.parse(String(data));
      if (frame.id !== current) return;
      clearTimeout(timer);
      cdp.off('message', listener);
      if (frame.error) reject(new Error(`${method}: ${frame.error.message}`));
      else resolve(frame.result);
    };
    cdp.on('message', listener);
    cdp.send(JSON.stringify({ id: current, sessionId, method, params }));
  });
  const errors = [];
  const notFound = [];
  const consoleMessages = [];
  cdp.on('message', (data) => {
    const frame = JSON.parse(String(data));
    if (frame.method === 'Runtime.exceptionThrown') {
      const details = frame.params.exceptionDetails;
      errors.push(`${details?.text ?? 'exception'} ${details?.exception?.description ?? ''}`.trim());
    }
    if (frame.method === 'Runtime.consoleAPICalled') {
      const text = (frame.params.args ?? []).map((arg) => arg.value ?? arg.description ?? '').join(' ');
      if (text) consoleMessages.push(`${frame.params.type}: ${text}`.slice(0, 2000));
    }
    if (frame.method === 'Network.responseReceived' && frame.params.response?.status === 404) {
      notFound.push(frame.params.response.url);
    }
  });
  await sessionCommand('Runtime.enable');
  await sessionCommand('Network.enable');
  await sessionCommand('Page.enable');
  await sessionCommand('Page.navigate', { url });
  const evaluate = async (expression) => {
    const result = await sessionCommand('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    return result?.result?.value;
  };
  const waitForExpression = async (expression, label, timeoutMs = 30_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await evaluate(expression).catch(() => false)) return;
      await delay(100);
    }
    const body = await evaluate('document.body.innerText').catch(() => '');
    const url = await evaluate('location.href').catch(() => '');
    throw new Error(`${label} timed out at ${url}\nBODY: ${String(body).slice(0, 2000)}\nCONSOLE: ${consoleMessages.slice(-10).join('\n')}\nERRORS: ${errors.slice(-5).join('\n')}`);
  };
  const focusComposer = () => evaluate(`(() => {
    const editor = document.querySelector('[data-chat-input="true"] .cm-content');
    if (!editor) return false;
    editor.focus();
    return true;
  })()`);
  const typeText = async (text) => {
    const focused = await focusComposer();
    if (!focused) throw new Error('composer editor not found');
    await sessionCommand('Input.insertText', { text });
  };
  const pressKey = async (keyName, codeName = keyName) => {
    const key = { key: keyName, code: codeName, windowsVirtualKeyCode: keyName === 'Enter' ? 13 : 27, nativeVirtualKeyCode: keyName === 'Enter' ? 13 : 27 };
    await sessionCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key });
    await sessionCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
  };
  const pressEnter = async () => {
    const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
    await sessionCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key });
    await sessionCommand('Input.dispatchKeyEvent', { type: 'char', text: '\r', ...key });
    await sessionCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
  };
  const pasteImage = (base64) => evaluate(`(() => {
    const bytes = Uint8Array.from(atob(${JSON.stringify(base64)}), (char) => char.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'dot.png', { type: 'image/png' }));
    const editor = document.querySelector('[data-chat-input="true"] .cm-content');
    if (!editor) return false;
    editor.focus();
    editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    return true;
  })()`);
  const click = (selector) => evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return false;
    element.click();
    return true;
  })()`);
  const clickSend = () => evaluate(`(() => {
    const arrow = document.querySelector('[data-composer-box] use[href="#tr-arrow-up"]')
      ?? document.querySelector('[data-composer-box] use[*|href="#tr-arrow-up"]');
    const button = arrow?.closest('button');
    if (!button) return false;
    button.click();
    return true;
  })()`);
  const bodyText = () => evaluate('document.body.innerText');
  const reload = async () => {
    await sessionCommand('Page.reload', { ignoreCache: true });
    await delay(1_500);
  };
  await delay(4_000);
  const body = await bodyText();
  return {
    body,
    errors,
    notFound,
    consoleMessages,
    evaluate,
    waitForExpression,
    focusComposer,
    typeText,
    pressEnter,
    pressKey,
    pasteImage,
    click,
    clickSend,
    bodyText,
    reload,
    close: () => cdp.close(),
  };
}
