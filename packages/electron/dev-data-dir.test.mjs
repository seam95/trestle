import { expect, test } from 'bun:test';
import path from 'node:path';
import { configureDevDataDir } from './dev-data-dir.mjs';

test('unpackaged desktop defaults to separate data and records the injected value', () => {
  const env = {};
  configureDevDataDir(env, false, '/home/test');
  expect(env.PIALO_DATA_DIR).toBe(path.join('/home/test', '.config', 'pialo-dev'));
  expect(env.PIALO_INJECTED_ENV).toBe('PIALO_DATA_DIR');
});

test('explicit paths and packaged desktop keep their existing data location', () => {
  const explicit = { PIALO_DATA_DIR: '/custom' };
  configureDevDataDir(explicit, false, '/home/test');
  expect(explicit).toEqual({ PIALO_DATA_DIR: '/custom' });
  const packaged = {};
  configureDevDataDir(packaged, true, '/home/test');
  expect(packaged).toEqual({});
});
