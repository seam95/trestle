import assert from 'node:assert/strict';
import test from 'node:test';

import {
  isCanaryVersion,
  isUpdateChannel,
  normalizeUpdateChannel,
  parseLoopbackUpdaterUrl,
  resolveUpdaterFeed,
} from './updater-feed.mjs';

const overrideEnvironment = {
  PIALO_E2E: '1',
  PIALO_UPDATER_E2E_URL: 'http://127.0.0.1:49152/updates/',
};

test('an installation with no configured feed has no updater', () => {
  assert.equal(resolveUpdaterFeed({ environment: {} }), null);
});

test('an explicit update URL becomes the generic feed', () => {
  assert.deepEqual(resolveUpdaterFeed({
    environment: { PIALO_UPDATER_URL: 'https://updates.example.com/pialo/' },
  }), {
    provider: 'generic',
    url: 'https://updates.example.com/pialo/',
  });
});

test('invalid or non-HTTP update URLs stay disabled', () => {
  for (const value of ['', '   ', 'not-a-url', 'ftp://updates.example.com/feed', 'file:///tmp/feed', 'https://user:secret@updates.example.com/feed']) {
    assert.equal(resolveUpdaterFeed({ environment: { PIALO_UPDATER_URL: value } }), null, value);
  }
});

test('the E2E loopback feed wins over the configured URL only in an explicit test build', () => {
  assert.deepEqual(resolveUpdaterFeed({
    environment: overrideEnvironment,
    testBuild: true,
  }), {
    provider: 'generic',
    url: 'http://127.0.0.1:49152/updates/',
  });

  for (const input of [
    { environment: overrideEnvironment },
    { environment: { ...overrideEnvironment, PIALO_E2E: '0' }, testBuild: true },
    { environment: { PIALO_UPDATER_E2E_URL: overrideEnvironment.PIALO_UPDATER_E2E_URL }, testBuild: true },
  ]) {
    assert.equal(resolveUpdaterFeed(input), null);
  }
});

test('an invalid E2E URL falls back to the configured feed, never to a built-in host', () => {
  for (const url of ['https://example.com/feed', 'http://localhost/feed', '']) {
    assert.equal(resolveUpdaterFeed({
      environment: { ...overrideEnvironment, PIALO_UPDATER_E2E_URL: url },
      testBuild: true,
    }), null);

    assert.deepEqual(resolveUpdaterFeed({
      environment: {
        ...overrideEnvironment,
        PIALO_UPDATER_E2E_URL: url,
        PIALO_UPDATER_URL: 'https://updates.example.com/pialo/',
      },
      testBuild: true,
    }), {
      provider: 'generic',
      url: 'https://updates.example.com/pialo/',
    });
  }
});

test('accepts only credential-free loopback HTTP(S) URLs', () => {
  assert.equal(parseLoopbackUpdaterUrl('http://127.0.0.1:8080/feed'), 'http://127.0.0.1:8080/feed');
  assert.equal(parseLoopbackUpdaterUrl('https://127.255.0.1/feed/'), 'https://127.255.0.1/feed/');
  assert.equal(parseLoopbackUpdaterUrl('http://[::1]:8080/feed'), 'http://[::1]:8080/feed');

  for (const value of [
    'http://localhost:8080/feed',
    'http://0.0.0.0:8080/feed',
    'http://192.168.1.5:8080/feed',
    'https://example.com/feed',
    'file:///tmp/feed',
    'ftp://127.0.0.1/feed',
    'http://user:secret@127.0.0.1/feed',
    'http://127.0.0.1/feed?token=secret',
    'http://127.0.0.1/feed#fragment',
    'not-a-url',
  ]) assert.equal(parseLoopbackUpdaterUrl(value), null, value);
});

test('the Canary channel reads the canary pre-release; on a release build every other stored value is Stable', () => {
  assert.equal(normalizeUpdateChannel('canary', '2.6.1'), 'canary');
  for (const value of ['stable', undefined, null, 'beta', 'Canary', 1]) assert.equal(normalizeUpdateChannel(value, '2.6.1'), 'stable');
  assert.deepEqual(['stable', 'canary', 'beta', undefined].map(isUpdateChannel), [true, true, false, false]);
});

test('a Canary build nobody picked a channel for stays on Canary; a stored pick wins', () => {
  const canaryBuild = '2.6.2-canary.20261105.7';
  for (const value of [undefined, null, 'beta']) assert.equal(normalizeUpdateChannel(value, canaryBuild), 'canary');
  assert.equal(normalizeUpdateChannel('stable', canaryBuild), 'stable');
});

test('a Canary build is told by the canary pre-release part of its version', () => {
  assert.equal(isCanaryVersion('2.5.4-canary.20261030.123'), true);
  for (const version of ['2.5.4', '2.5.4-beta.1', 'canary', undefined]) assert.equal(isCanaryVersion(version), false);
});
