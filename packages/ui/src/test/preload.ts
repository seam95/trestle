// happy-dom implements Element.getAnimations(), so Base UI waits for open and
// close animations through MutationObserver and animation frames, which most
// suites do not install. Nothing animates in happy-dom; this flag is Base UI's
// switch for test environments and takes the same path happy-dom 18 took.
Object.assign(globalThis, { BASE_UI_ANIMATIONS_DISABLED: true });

const memoryStorage = (): Storage => {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => { values.clear(); },
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => { values.delete(key); },
    setItem: (key: string, value: string) => { values.set(key, String(value)); },
  };
};

for (const name of ['localStorage', 'sessionStorage'] as const) {
  if (!(name in globalThis)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: memoryStorage() });
  }
}

if (!('requestAnimationFrame' in globalThis)) {
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value: (callback: FrameRequestCallback) => {
      queueMicrotask(() => callback(performance.now()));
      return 0;
    },
  });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', {
    configurable: true,
    writable: true,
    value: () => undefined,
  });
}
