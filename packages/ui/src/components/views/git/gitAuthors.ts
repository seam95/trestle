import type { GitIdentityProfile } from '@/lib/api/types';
import { isCompleteIdentity } from '@/lib/api/git-identity';

const sameAuthor = (
  profile: Pick<GitIdentityProfile, 'userName' | 'userEmail'>,
  author: { userName?: string | null; userEmail?: string | null },
): boolean => profile.userName === (author.userName ?? '')
  && profile.userEmail === (author.userEmail ?? '');

export const offeredAuthors = (
  profiles: GitIdentityProfile[],
  globalIdentity: GitIdentityProfile | null,
): GitIdentityProfile[] => {
  const seen = new Set<string>(globalIdentity ? [globalIdentity.id] : []);
  const selectable = profiles.filter((profile) => {
    if (seen.has(profile.id) || !isCompleteIdentity(profile)) return false;
    seen.add(profile.id);
    return true;
  });
  return globalIdentity ? [globalIdentity, ...selectable] : selectable;
};

/**
 * Resolves the identity a repository currently uses. A manual local Git author
 * that matches no profile shows as a synthetic, non-persisted entry.
 */
export const activeAuthor = (
  profiles: GitIdentityProfile[],
  globalIdentity: GitIdentityProfile | null,
  currentIdentity: { userName?: string | null; userEmail?: string | null } | null | undefined,
): GitIdentityProfile | null => {
  if (!currentIdentity?.userName && !currentIdentity?.userEmail) return null;

  const profile = profiles.find((entry) => entry.id !== 'global' && sameAuthor(entry, currentIdentity));
  if (profile) return profile;
  if (globalIdentity && sameAuthor(globalIdentity, currentIdentity)) return globalIdentity;

  return {
    id: 'local-config',
    name: currentIdentity.userName ?? '',
    userName: currentIdentity.userName ?? '',
    userEmail: currentIdentity.userEmail ?? '',
    color: 'info',
    icon: 'user',
  };
};
