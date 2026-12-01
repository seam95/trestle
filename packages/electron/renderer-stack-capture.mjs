const armed = new WeakMap();

const bundledScript = (value) => {
  try {
    const url = new URL(value);
    if (url.protocol !== 'pialo-ui:' || url.host !== 'app' || url.search || url.hash) return null;
    return /^\/assets\/([a-zA-Z0-9_.-]+\.js)$/.exec(url.pathname)?.[1] ?? null;
  } catch {
    return null;
  }
};

export const disarmRendererStack = (debuggerApi) => {
  const state = armed.get(debuggerApi);
  if (!state) return;
  armed.delete(debuggerApi);
  clearTimeout(state.timer);
  state.cancel?.();
  debuggerApi.removeListener('message', state.onMessage);
  debuggerApi.removeListener('detach', state.onDetach);
  if (state.isPaused && debuggerApi.isAttached()) {
    try { void debuggerApi.sendCommand('Debugger.resume').catch(() => {}); } catch { }
  }
  try { if (debuggerApi.isAttached()) debuggerApi.detach(); } catch { }
};

export const armRendererStack = (debuggerApi, isCurrent, timeoutMs = 2000) => {
  if (!debuggerApi || armed.has(debuggerApi) || !isCurrent() || debuggerApi.isAttached()) return;
  try { debuggerApi.attach('1.3'); } catch { return; }
  const state = { scripts: new Map(), ready: false, paused: null, isPaused: false, timer: null, cancel: null };
  state.onMessage = (_event, method, params) => {
    if (method === 'Debugger.scriptParsed') {
      const script = bundledScript(params?.url);
      if (script) state.scripts.set(params.scriptId, script);
    }
    if (method === 'Debugger.paused') {
      state.isPaused = true;
      state.paused?.(params?.callFrames ?? []);
    }
    if (method === 'Debugger.resumed') state.isPaused = false;
  };
  state.onDetach = () => disarmRendererStack(debuggerApi);
  armed.set(debuggerApi, state);
  debuggerApi.on('message', state.onMessage);
  debuggerApi.on('detach', state.onDetach);
  state.timer = setTimeout(() => disarmRendererStack(debuggerApi), timeoutMs);
  void debuggerApi.sendCommand('Debugger.enable').then(() => {
    if (armed.get(debuggerApi) !== state) return;
    if (!isCurrent()) { disarmRendererStack(debuggerApi); return; }
    clearTimeout(state.timer);
    state.timer = null;
    state.ready = true;
  }).catch(() => { if (armed.get(debuggerApi) === state) disarmRendererStack(debuggerApi); });
};

export const captureRendererStack = async ({ debuggerApi, isCurrent, signal, timeoutMs = 2000 }) => {
  if (!isCurrent() || signal?.aborted) return { status: 'cancelled' };
  const state = armed.get(debuggerApi);
  if (!state?.ready) return { status: debuggerApi?.isAttached() ? 'debugger-busy' : 'not-armed' };
  let timer;
  let onAbort;
  const paused = new Promise((resolve) => { state.paused = resolve; });
  const interrupted = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ status: 'timeout' }), timeoutMs);
    onAbort = () => resolve({ status: 'cancelled' });
    state.cancel = onAbort;
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
  const work = (async () => {
    const command = debuggerApi.sendCommand('Debugger.pause');
    const [frames] = await Promise.all([paused, command]);
    if (armed.get(debuggerApi) !== state) return { status: 'cancelled' };
    await debuggerApi.sendCommand('Debugger.resume');
    state.isPaused = false;
    if (!isCurrent() || signal?.aborted) return { status: 'cancelled' };
    return {
      status: 'completed',
      frames: frames.slice(0, 50).flatMap((frame) => {
        const script = state.scripts.get(frame.location?.scriptId);
        if (!script || !Number.isSafeInteger(frame.location.lineNumber) || !Number.isSafeInteger(frame.location.columnNumber)) return [];
        return [{ script, line: frame.location.lineNumber + 1, column: frame.location.columnNumber + 1 }];
      }),
    };
  })().catch(() => ({ status: 'failed' }));
  try {
    return await Promise.race([work, interrupted]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    disarmRendererStack(debuggerApi);
  }
};
