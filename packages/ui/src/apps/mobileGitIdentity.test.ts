import { describe, expect, test } from 'bun:test';
import type { GitIdentityProfile } from '@/lib/api/git-identity';
import { mobileActiveIdentity, mobileSelectableIdentities } from './mobileGitIdentity';

const globalIdentity: GitIdentityProfile = { id: 'global', name: 'Global', userName: 'Global Author', userEmail: 'global@example.com' };
const work: GitIdentityProfile = { id: 'work', name: 'Work', userName: 'Work Author', userEmail: 'work@example.com' };
const incomplete: GitIdentityProfile = { id: 'legacy', name: 'Legacy', userName: '', userEmail: '' };

describe('mobile Git identity choices', () => {
  test('offers the global identity first, keeps stored order, and removes duplicates', () => {
    expect(mobileSelectableIdentities([work, globalIdentity, work], globalIdentity))
      .toEqual([globalIdentity, work]);
    expect(mobileSelectableIdentities([work], null)).toEqual([work]);
  });

  test('leaves an identity without a name and email out of the menu', () => {
    expect(mobileSelectableIdentities([incomplete, work], null)).toEqual([work]);
  });

  test('prefers the stored profile that matches the repository author', () => {
    expect(mobileActiveIdentity(
      [work],
      { ...globalIdentity, userName: work.userName, userEmail: work.userEmail },
      { userName: work.userName, userEmail: work.userEmail },
      null,
    )).toBe(work);
  });

  test('uses the matching global identity and derives a local one for an unknown author', () => {
    expect(mobileActiveIdentity([work], globalIdentity, { userName: globalIdentity.userName, userEmail: globalIdentity.userEmail }, null))
      .toBe(globalIdentity);
    expect(mobileActiveIdentity([work], globalIdentity, { userName: 'Local', userEmail: 'local@example.com' }, null)).toEqual({
      id: 'local-config',
      name: 'Local',
      userName: 'Local',
      userEmail: 'local@example.com',
      color: 'info',
      icon: 'user',
    });
  });
});
