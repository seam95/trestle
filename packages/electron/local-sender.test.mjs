import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createLocalSender } from './local-sender.mjs';

const createSender = ({ state = {}, isDev = false } = {}) => createLocalSender({
  getStartupState: () => state,
  isDev,
  uiProtocol: 'pialo-ui',
  devUiPort: () => '5280',
});

const contents = (url) => ({ getURL: () => url });

describe('local sender policy', () => {
  const state = {
    localOrigin: 'http://127.0.0.1:51761',
    sidecarUrl: 'http://127.0.0.1:51761',
  };

  it('accepts the packaged application document', () => {
    assert.equal(createSender({ state })(contents('pialo-ui://app/index.html')), true);
  });

  it('accepts the local server origin', () => {
    assert.equal(createSender({ state })(contents('http://127.0.0.1:51761/index.html')), true);
  });

  it('accepts the development UI origin only in development', () => {
    const url = 'http://127.0.0.1:5280/index.html';
    assert.equal(createSender({ state, isDev: true })(contents(url)), true);
    assert.equal(createSender({ state, isDev: false })(contents(url)), false);
  });

  it('refuses another server, an arbitrary loopback port and a non-http document', () => {
    const sender = createSender({ state });
    assert.equal(sender(contents('https://remote.example/index.html')), false);
    assert.equal(sender(contents('http://127.0.0.1:3000/index.html')), false);
    assert.equal(sender(contents('file:///tmp/index.html')), false);
    assert.equal(sender(contents('')), false);
    assert.equal(sender(null), false);
  });

  it('refuses when the document URL cannot be parsed', () => {
    assert.equal(createSender({ state })({ getURL: () => 'not a url' }), false);
    assert.equal(createSender({ state })({ getURL: () => { throw new Error('gone'); } }), false);
  });
});
