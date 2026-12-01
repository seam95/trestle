import { describe, expect, test } from 'bun:test';
import { fetchStartupDiagnostics, getInitRecoveryDescriptionKey } from './startupDiagnostics';

describe('startup diagnostics', () => {
  test('reports a Pi host that is not ready even when Pialo health is ok', async () => {
    const controller = new AbortController();
    const result = await fetchStartupDiagnostics(controller.signal, async (path, options) => {
      expect(path).toBe('/health');
      expect(options?.signal).toBe(controller.signal);
      expect(options?.cache).toBe('no-store');
      return Response.json({
        status: 'ok',
        piHostReady: false,
      });
    });
    expect(result).toEqual({ error: null });
  });

  test('surfaces a non-ok health status alongside a not-ready Pi host', async () => {
    expect(await fetchStartupDiagnostics(new AbortController().signal, async () => Response.json({
      status: 'degraded',
      piHostReady: false,
    }))).toEqual({ error: 'degraded' });
  });

  test('does not present a historical error as a current failure after recovery', async () => {
    expect(await fetchStartupDiagnostics(new AbortController().signal, async () => Response.json({
      piHostReady: true,
    }))).toBeNull();
  });

  test('does not infer a Pi failure from absent readiness fields', async () => {
    expect(await fetchStartupDiagnostics(new AbortController().signal, async () => Response.json({
      status: 'ok',
    }))).toBeNull();
  });

  test('rejects HTTP errors rather than trusting their response body', async () => {
    await expect(fetchStartupDiagnostics(new AbortController().signal, async () => Response.json({
      piHostReady: false,
    }, { status: 401 }))).rejects.toThrow('Startup diagnostics request failed (401)');
  });

  test('rejects malformed health data', async () => {
    await expect(fetchStartupDiagnostics(new AbortController().signal, async () => Response.json({
      piHostReady: 'false',
    }))).rejects.toThrow();
    await expect(fetchStartupDiagnostics(new AbortController().signal, async () => new Response('not JSON')))
      .rejects.toThrow();
  });

  test('propagates transport failures and request cancellation', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(fetchStartupDiagnostics(controller.signal, async (_path, options) => {
      options?.signal?.throwIfAborted();
      return Response.json({ piHostReady: false });
    })).rejects.toThrow();
    await expect(fetchStartupDiagnostics(new AbortController().signal, async () => {
      throw new Error('Server unreachable');
    })).rejects.toThrow('Server unreachable');
  });

  test('asks to check the server only when it could not be reached', () => {
    expect(getInitRecoveryDescriptionKey(null, { step: 'serverUnreachable', message: null }))
      .toBe('startup.initRecovery.serverUnreachable');
    expect(getInitRecoveryDescriptionKey(null, { step: 'hostUnavailable', message: null }))
      .toBe('startup.initRecovery.hostUnavailable');
    expect(getInitRecoveryDescriptionKey(null, { step: 'unexpected', message: 'boom' }))
      .toBe('startup.initRecovery.unexpected');
    expect(getInitRecoveryDescriptionKey(null, null)).toBe('startup.initRecovery.unexpected');
  });

  test('server diagnostics win over the client-side failure guess', () => {
    expect(getInitRecoveryDescriptionKey({ error: 'crash' }, { step: 'serverUnreachable', message: null }))
      .toBe('startup.initRecovery.hostUnavailable');
  });
});
