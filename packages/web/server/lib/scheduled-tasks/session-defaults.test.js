import { describe, expect, it } from 'vitest';

import { resolveSessionDefaults } from './session-defaults.js';

describe('resolveSessionDefaults', () => {
  it('prefers the project default, then the global one, keeping each variant with its model', () => {
    const settings = { defaultModel: 'anthropic/claude-sonnet-5', defaultVariant: 'high' };
    expect(resolveSessionDefaults({ settings, project: { defaultModel: 'openai/gpt-6' } }))
      .toEqual({ providerID: 'openai', modelID: 'gpt-6', variant: null });
    expect(resolveSessionDefaults({ settings, project: {} }))
      .toEqual({ providerID: 'anthropic', modelID: 'claude-sonnet-5', variant: 'high' });
  });

  it('leaves everything to the host when nothing is set', () => {
    expect(resolveSessionDefaults({ settings: {}, project: null }))
      .toEqual({ providerID: null, modelID: null, variant: null });
    expect(resolveSessionDefaults({ settings: { defaultModel: 'no-slash' }, project: null }).modelID).toBeNull();
  });

  it('uses the shared Pi model ahead of a legacy profile model', () => {
    const settings = { defaultModel: 'legacy/model', defaultVariant: 'off' };
    const host = { configured: true, model: { provider: 'magpie-pialo', id: 'vendor/model' }, thinkingLevel: 'high' };
    expect(resolveSessionDefaults({ settings, host })).toEqual({ providerID: 'magpie-pialo', modelID: 'vendor/model', variant: 'high' });
    expect(resolveSessionDefaults({ settings, host, project: { defaultModel: 'project/model' } }))
      .toEqual({ providerID: 'project', modelID: 'model', variant: null });
    expect(resolveSessionDefaults({ settings, host: { configured: true, model: null, thinkingLevel: null } }))
      .toEqual({ providerID: null, modelID: null, variant: null });
  });
});
