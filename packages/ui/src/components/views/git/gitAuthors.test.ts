import { describe, expect, test } from 'bun:test';
import type { GitIdentityProfile } from '@/lib/api/types';
import { activeAuthor, offeredAuthors } from './gitAuthors';

const globalIdentity: GitIdentityProfile = { id: 'global', name: 'Global', userName: 'Global Author', userEmail: 'global@example.com' };
const work: GitIdentityProfile = { id: 'work', name: 'Work', userName: 'Work Author', userEmail: 'work@example.com', transport: 'system' };
const signed: GitIdentityProfile = {
  id: 'signed', name: 'Signed author', userName: 'Signed Author', userEmail: 'signed@example.com',
  transport: 'ssh', sshCredentialId: 'key-1', signCommits: true, signingKey: '/public/signing.pub',
};
const plain: GitIdentityProfile = { id: 'plain', name: 'Author', userName: 'Plain Author', userEmail: 'plain@example.com' };
const profiles = [work, signed, plain];

describe('Git view authors', () => {
  test('offers the global author first, then every complete stored author', () => {
    expect(offeredAuthors(profiles, globalIdentity)).toEqual([globalIdentity, ...profiles]);
  });

  test('retains ID deduplication, ordering, and stored signing data', () => {
    expect(offeredAuthors([signed, work, signed], globalIdentity)).toEqual([globalIdentity, signed, work]);
    expect(offeredAuthors([signed], null)[0]).toBe(signed);
    expect(offeredAuthors([signed], null)[0].signCommits).toBe(true);
  });

  test('prefers a matching stored author over a matching global author and preserves signing', () => {
    expect(activeAuthor(
      profiles,
      { ...globalIdentity, userName: signed.userName, userEmail: signed.userEmail },
      { userName: signed.userName, userEmail: signed.userEmail },
    )).toBe(signed);
  });

  test('uses the matching global author when no stored author matches', () => {
    expect(activeAuthor(profiles, globalIdentity, { userName: globalIdentity.userName, userEmail: globalIdentity.userEmail }))
      .toBe(globalIdentity);
  });

  test('derives a local author from name and email without transport fields', () => {
    expect(activeAuthor(profiles, globalIdentity, { userName: 'Local Author', userEmail: 'local@example.com' })).toEqual({
      id: 'local-config', name: 'Local Author', userName: 'Local Author', userEmail: 'local@example.com', color: 'info', icon: 'user',
    });
  });

  test('has no author when the repository reports none', () => {
    expect(activeAuthor(profiles, globalIdentity, null)).toBeNull();
    expect(activeAuthor([], null, { userName: '', userEmail: '' })).toBeNull();
  });
});
