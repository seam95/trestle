import { describe, expect, it } from 'vitest';

import { INJECTED_ENV_KEY, assignInjectedEnv, injectedEnvKeys, withUserEnv, withoutInjectedEnv } from './injected-env.js';

describe('assignInjectedEnv', () => {
  it('sets the values and records their names', () => {
    const env = { PATH: '/usr/bin' };

    expect(assignInjectedEnv(env, { PIALO_RUNTIME: 'desktop', PIALO_DESKTOP_NOTIFY: 'true' })).toBe(env);

    expect(env).toEqual({
      PATH: '/usr/bin',
      PIALO_RUNTIME: 'desktop',
      PIALO_DESKTOP_NOTIFY: 'true',
      [INJECTED_ENV_KEY]: 'PIALO_RUNTIME,PIALO_DESKTOP_NOTIFY',
    });
    expect(injectedEnvKeys(env)).toEqual(new Set(['PIALO_RUNTIME', 'PIALO_DESKTOP_NOTIFY', INJECTED_ENV_KEY]));
  });

  it('leaves a value the shell already had as the user\'s', () => {
    const env = { USER_PASSWORD: 'theirs', PIALO_SKIP_API_COMPRESSION: 'false' };

    assignInjectedEnv(env, {
      USER_PASSWORD: 'theirs',
      USER_SERVER_PASSWORD: 'theirs',
      PIALO_SKIP_API_COMPRESSION: env.PIALO_SKIP_API_COMPRESSION || 'true',
    });

    expect(env.PIALO_SKIP_API_COMPRESSION).toBe('false');
    expect(injectedEnvKeys(env)).toEqual(new Set(['USER_SERVER_PASSWORD', INJECTED_ENV_KEY]));
  });

  it('adds to a record inherited from the parent process', () => {
    const env = assignInjectedEnv({}, { PIALO_RUNTIME: 'desktop' });
    const child = assignInjectedEnv({ ...env }, { USER_CONFIG: '/tmp/host.json', PIALO_RUNTIME: 'desktop' });

    expect(child[INJECTED_ENV_KEY]).toBe('PIALO_RUNTIME,USER_CONFIG');
    expect(env[INJECTED_ENV_KEY]).toBe('PIALO_RUNTIME');
  });

  it('skips undefined values and writes no record when nothing changed', () => {
    const env = { PIALO_HOST: '0.0.0.0' };

    assignInjectedEnv(env, { PIALO_UI_PASSWORD: undefined, PIALO_HOST: '0.0.0.0' });

    expect(env).toEqual({ PIALO_HOST: '0.0.0.0' });
    expect(injectedEnvKeys(env).size).toBe(0);
  });
});

describe('injectedEnvKeys', () => {
  it('ignores a malformed record', () => {
    expect(injectedEnvKeys({ [INJECTED_ENV_KEY]: '' }).size).toBe(0);
    expect(injectedEnvKeys({ [INJECTED_ENV_KEY]: ',,' })).toEqual(new Set([INJECTED_ENV_KEY]));
  });
});

describe('withoutInjectedEnv', () => {
  it('drops what Pialo put into the shell and keeps the user\'s own', () => {
    const env = assignInjectedEnv({ PATH: '/usr/bin', USER_PASSWORD: 'theirs' }, {
      PIALO_DIST_DIR: '/Applications/Pialo.app/web-dist',
      PIALO_UI_PASSWORD: 'desktop',
      USER_PASSWORD: 'theirs',
    });

    expect(withoutInjectedEnv(env)).toEqual({ PATH: '/usr/bin', USER_PASSWORD: 'theirs' });
    expect(withoutInjectedEnv({ PATH: '/usr/bin' })).toEqual({ PATH: '/usr/bin' });
  });
});

describe('withUserEnv', () => {
  it('hands a value over as the user\'s own, so a server started with it keeps it', () => {
    const env = assignInjectedEnv({ PATH: '/usr/bin' }, { PIALO_UI_PASSWORD: 'old', PIALO_RUNTIME: 'web' });

    const next = withUserEnv(env, { PIALO_UI_PASSWORD: 'kept' });

    expect(withoutInjectedEnv(next)).toEqual({ PATH: '/usr/bin', PIALO_UI_PASSWORD: 'kept' });
    expect(withoutInjectedEnv(withUserEnv({ A: '1' }, { B: '2' }))).toEqual({ A: '1', B: '2' });
  });
});
