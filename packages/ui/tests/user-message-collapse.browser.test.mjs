// Opt in with PIALO_TEST_CHROME=/path/to/chrome node --test packages/ui/tests/user-message-collapse.browser.test.mjs
// Starts an isolated Vite fixture, never the Pialo application server.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { CdpClient, createPageTarget, launchChrome, reservePort, resolveChrome, wait } from '../../../scripts/perf/cdp.mjs';

const repo = fileURLToPath(new URL('../../../', import.meta.url));

const table = [
    '### 3.3 周边工具',
    '',
    '| 能力 | Claude | ZCode |',
    '| --- | --- | --- |',
    '| 派发 | Agent | Agent |',
    '| 续接 | SendMessage | SendMessage |',
    '| 投递 | SubagentHandback | RespondToCoordinator |',
    '| 停止 | TaskStop | TaskStop |',
    '| 列表 | ListAgents | 无 |',
    '',
    'Claude 的工具面明显更宽，代价是模型要判断的边界更多。',
].join('\n');

const prose = '这是一条很长的用户消息，用来检查折叠行为。'.repeat(80);

test('a collapsed user message keeps two lines whatever its markdown holds', {
    skip: !process.env.PIALO_TEST_CHROME && 'Set PIALO_TEST_CHROME to run the browser regression',
    timeout: 120_000,
}, async () => {
    const { createServer } = await import('vite');
    mkdirSync(path.join(repo, 'packages/ui/tmp'), { recursive: true });
    const fixture = mkdtempSync(path.join(repo, 'packages/ui/tmp/user-message-collapse-'));
    let server;
    let browser;
    let client;
    try {
        writeFileSync(path.join(fixture, 'useEffectiveDirectory.ts'), `
            export const useEffectiveDirectory = () => undefined;
            export const resolveEffectiveDirectory = () => undefined;
        `);
        writeFileSync(path.join(fixture, 'index.html'), '<!doctype html><html><head><link rel="icon" href="data:,"></head><body><div id="root"></div><script type="module" src="/fixture.tsx"></script></body></html>');
        writeFileSync(path.join(fixture, 'fixture.tsx'), `
            import React from 'react';
            import { createRoot } from 'react-dom/client';
            import UserTextPart from '@/components/chat/message/parts/UserTextPart';
            import { I18nContext } from '@/lib/i18n/react-context';
            import { dict } from '@/lib/i18n/messages/en';
            import '@/index.css';

            const i18n = { locale: 'en', direction: 'ltr', locales: ['en'], setLocale() {}, label: locale => locale, t: key => dict[key] ?? key };
            const root = createRoot(document.getElementById('root'));
            window.fixtureErrors = [];
            window.addEventListener('error', event => window.fixtureErrors.push(String(event.error?.stack ?? event.message)));
            window.addEventListener('unhandledrejection', event => window.fixtureErrors.push(String(event.reason?.stack ?? event.reason)));

            window.renderMessage = (text, expanded) => {
                root.render(
                    <I18nContext.Provider value={i18n}>
                        <UserTextPart
                            part={{ type: 'text', text }}
                            isMobile={false}
                            messageExpanded={expanded}
                            onExpandMessage={() => {}}
                            partIndex={0}
                            onTruncationChange={() => {}}
                            onCollapsedLinesChange={() => {}}
                            attachmentFilenames={[]}
                        />
                    </I18nContext.Provider>
                );
            };

            const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

            window.measureMessage = async (text, expanded) => {
                window.renderMessage(text, expanded);
                const deadline = Date.now() + 15000;
                while (!document.querySelector('.typography-markdown-body .markdown-content')) {
                    if (Date.now() > deadline) throw new Error('Markdown did not render: ' + window.fixtureErrors.join(' | '));
                    await nextFrame();
                }
                await nextFrame();
                await document.fonts.ready;
                await nextFrame();
                const element = document.querySelector('.typography-markdown-body');
                const lineHeight = parseFloat(getComputedStyle(element).lineHeight);
                return {
                    collapsed: element.hasAttribute('data-user-message-collapsed'),
                    clientHeight: element.clientHeight,
                    scrollHeight: element.scrollHeight,
                    lineHeight,
                };
            };
        `);
        server = await createServer({
            configFile: false, root: fixture, logLevel: 'error', cacheDir: path.join(fixture, '.vite'),
            css: { postcss: repo },
            resolve: { alias: [
                { find: '@/hooks/useEffectiveDirectory', replacement: path.join(fixture, 'useEffectiveDirectory.ts') },
                { find: '@', replacement: path.join(repo, 'packages/ui/src') },
            ] },
            server: { host: 'localhost', port: 0, hmr: false, watch: null, fs: { allow: [repo, realpathSync(path.join(repo, 'node_modules'))] } },
        });
        await server.listen();
        const port = await reservePort();
        browser = launchChrome({ chrome: resolveChrome(process.env.PIALO_TEST_CHROME), port, profileDir: path.join(fixture, 'profile'), headless: true });
        const target = await createPageTarget(port);
        client = new CdpClient(target.webSocketDebuggerUrl);
        await client.connect();
        const browserErrors = [];
        client.on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
            browserErrors.push(exceptionDetails.exception?.description ?? exceptionDetails.text);
        });
        client.on('Log.entryAdded', ({ entry }) => {
            if (entry.level !== 'error') return;
            // The fixture has no Pialo server, so the app's API reads 404 here.
            if (entry.url?.includes('/api/')) return;
            browserErrors.push(entry.text + (entry.url ? ` (${entry.url})` : ''));
        });
        client.on('Runtime.consoleAPICalled', ({ type, args }) => {
            if (type === 'error') browserErrors.push(args.map((arg) => arg.value ?? arg.description).join(' '));
        });
        await client.send('Runtime.enable');
        await client.send('Log.enable');
        const evaluate = async (expression) => {
            const result = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
            assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
            return result.result.value;
        };
        await client.send('Page.enable');
        await client.send('Page.navigate', { url: server.resolvedUrls.local[0] });
        const deadline = Date.now() + 60_000;
        while (!await evaluate('typeof window.measureMessage === "function"')) {
            assert.equal(browserErrors.length, 0, browserErrors.join('\n'));
            assert.ok(Date.now() < deadline, 'Fixture loaded');
            await wait(50);
        }
        for (const [label, text] of [['a table', table], ['prose', prose]]) {
            const collapsed = await evaluate(`window.measureMessage(${JSON.stringify(text)}, false)`);
            assert.equal(collapsed.collapsed, true, `${label}: rendered collapsed`);
            assert.ok(
                collapsed.clientHeight <= collapsed.lineHeight * 2 + 1,
                `${label}: the collapsed message keeps two lines, got ${collapsed.clientHeight}px for a ${collapsed.lineHeight}px line`,
            );
            assert.ok(collapsed.scrollHeight > collapsed.clientHeight, `${label}: the rest waits behind show more`);
            const expanded = await evaluate(`window.measureMessage(${JSON.stringify(text)}, true)`);
            assert.equal(expanded.collapsed, false, `${label}: expanded on request`);
            assert.ok(expanded.clientHeight > expanded.lineHeight * 2, `${label}: expanding shows the whole message`);
        }
        assert.deepEqual(browserErrors, []);
    } finally {
        client?.close();
        if (browser && browser.exitCode === null) {
            const exited = once(browser, 'exit');
            browser.kill('SIGTERM');
            await Promise.race([exited, wait(3_000)]);
            if (browser.exitCode === null) browser.kill('SIGKILL');
        }
        server?.httpServer?.closeAllConnections();
        await server?.close();
        rmSync(fixture, { recursive: true, force: true });
    }
});
