import type { AppRouteState } from './serializeRoute';

const BACK_GUARD_KEY = '__pialoBackGuard';

type BackGuardState = { [BACK_GUARD_KEY]?: boolean };

export function isBackGuardEntry(): boolean {
  const state: BackGuardState | null = window.history.state;
  return state?.[BACK_GUARD_KEY] === true;
}

export function pushBackGuard(): void {
  window.history.pushState({ [BACK_GUARD_KEY]: true }, '');
}

export function pushRouteEntry(state: { route?: AppRouteState }, url: string): void {
  if (!isBackGuardEntry()) {
    window.history.pushState(state, '', url);
    return;
  }
  window.history.replaceState(state, '', url);
  pushBackGuard();
}
