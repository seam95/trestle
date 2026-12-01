import { describe, expect, test } from 'bun:test';

import { resolveSettingsSlug } from './metadata';

describe('settings page slugs', () => {
  test('a slug saved before the merge opens the page that absorbed it', () => {
    expect(resolveSettingsSlug('sessions')).toBe('chat');
    expect(resolveSettingsSlug('notifications')).toBe('general');
    expect(resolveSettingsSlug('git')).toBe('general');
    expect(resolveSettingsSlug('tunnel')).toBe('remote-access');
    expect(resolveSettingsSlug('remote-instances')).toBe('remote-access');
  });

  test('the merged page slugs open themselves', () => {
    expect(resolveSettingsSlug('general')).toBe('general');
    expect(resolveSettingsSlug('chat')).toBe('chat');
    expect(resolveSettingsSlug('remote-access')).toBe('remote-access');
  });
});
