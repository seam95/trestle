
import React from 'react';

const KEYBOARD_EVENT_GRACE_MS = 600;

declare global {
  interface Window {
    __PIALO_HARDWARE_KEYBOARD__?: boolean;
  }
}

const initialNativeAnswer = typeof window !== 'undefined'
  && typeof window.__PIALO_HARDWARE_KEYBOARD__ === 'boolean'
  ? window.__PIALO_HARDWARE_KEYBOARD__
  : null;

let hardwareKeyboardAttached = initialNativeAnswer === true;
const hasNativeAnswer = initialNativeAnswer !== null;
let focusProbeTimer: number | null = null;
const subscribers = new Set<() => void>();

if (hardwareKeyboardAttached && typeof document !== 'undefined') {
  document.documentElement.classList.add('tr-hardware-keyboard');
}

const clearFocusProbe = (): void => {
  if (focusProbeTimer === null) return;
  window.clearTimeout(focusProbeTimer);
  focusProbeTimer = null;
};

const setHardwareKeyboardAttached = (value: boolean): void => {
  if (hardwareKeyboardAttached === value) return;
  hardwareKeyboardAttached = value;
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('tr-hardware-keyboard', value);
  }
  for (const listener of subscribers) listener();
};

export const observeEditorFocus = (): void => {
  if (hasNativeAnswer || typeof window === 'undefined' || typeof document === 'undefined') return;
  if (document.documentElement.classList.contains('tr-keyboard-open')) return;
  clearFocusProbe();
  focusProbeTimer = window.setTimeout(() => {
    focusProbeTimer = null;
    setHardwareKeyboardAttached(true);
  }, KEYBOARD_EVENT_GRACE_MS);
};

const isHardwareKeyboardAttached = (): boolean => hardwareKeyboardAttached;

const subscribeHardwareKeyboard = (listener: () => void): (() => void) => {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
};

export function useHardwareKeyboard(): boolean {
  return React.useSyncExternalStore(
    subscribeHardwareKeyboard,
    isHardwareKeyboardAttached,
    () => false,
  );
}
