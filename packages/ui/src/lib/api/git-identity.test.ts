import { describe, expect, test } from 'bun:test';
import { gitIdentityProfileSchema, identityTransport, isCompleteIdentity } from './git-identity';

const profile = (transport: 'ssh' | 'system' | 'anonymous', extra: Record<string, unknown> = {}) => ({
  id: 'work',
  name: 'Work',
  userName: 'Octo',
  userEmail: 'octo@example.com',
  transport,
  ...extra,
});

describe('git identity profiles', () => {
  test('accepts the local transports', () => {
    expect(gitIdentityProfileSchema.parse(profile('system'))).toEqual(profile('system'));
    expect(gitIdentityProfileSchema.parse(profile('anonymous'))).toEqual(profile('anonymous'));
    expect(gitIdentityProfileSchema.parse(profile('ssh', { sshCredentialId: 'key-1' })))
      .toEqual(profile('ssh', { sshCredentialId: 'key-1' }));
  });

  test('requires a managed key only for the SSH transport', () => {
    expect(gitIdentityProfileSchema.safeParse(profile('ssh')).success).toBe(false);
    expect(gitIdentityProfileSchema.safeParse(profile('system', { sshCredentialId: 'key-1' })).success).toBe(false);
  });

  test('defaults a profile without a transport to the system Git configuration', () => {
    expect(identityTransport({})).toBe('system');
    expect(identityTransport(undefined)).toBe('system');
    expect(identityTransport({ transport: 'anonymous' })).toBe('anonymous');
  });

  test('knows when an author is complete enough to apply', () => {
    expect(isCompleteIdentity({ userName: 'Octo', userEmail: 'octo@example.com' })).toBe(true);
    expect(isCompleteIdentity({ userName: '', userEmail: 'octo@example.com' })).toBe(false);
    expect(isCompleteIdentity({ userName: 'Octo', userEmail: 'octo@example.com', transport: 'ssh', sshCredentialId: null })).toBe(false);
    expect(isCompleteIdentity({ userName: 'Octo', userEmail: 'octo@example.com', transport: 'ssh', sshCredentialId: 'key-1' })).toBe(true);
  });
});
