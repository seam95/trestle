import { isCompleteIdentity, type GitIdentityProfile } from '@/lib/api/git-identity';

type CurrentGitAuthor = { userName?: string | null; userEmail?: string | null };

const sameAuthor = (profile: GitIdentityProfile, author: CurrentGitAuthor): boolean => (
  profile.userName === (author.userName ?? '') && profile.userEmail === (author.userEmail ?? '')
);

/**
 * Local Git identity choices for the mobile Changes pane. The global Git
 * identity leads, stored profiles follow, and duplicate or incomplete entries
 * stay out of the menu.
 */
export const mobileSelectableIdentities = (
  profiles: readonly GitIdentityProfile[],
  globalIdentity: GitIdentityProfile | null,
): GitIdentityProfile[] => {
  const seen = new Set<string>();
  const offered: GitIdentityProfile[] = [];
  for (const profile of globalIdentity ? [globalIdentity, ...profiles] : profiles) {
    if (!isCompleteIdentity(profile) || seen.has(profile.id)) continue;
    seen.add(profile.id);
    offered.push(profile);
  }
  return offered;
};

export const mobileActiveIdentity = (
  profiles: readonly GitIdentityProfile[],
  globalIdentity: GitIdentityProfile | null,
  current: CurrentGitAuthor | null | undefined,
  fallbackName: string | null,
): GitIdentityProfile | null => {
  if (!current) return globalIdentity;
  const stored = profiles.find((profile) => sameAuthor(profile, current));
  if (stored) return stored;
  if (globalIdentity && sameAuthor(globalIdentity, current)) return globalIdentity;
  if (!current.userName && !current.userEmail) return globalIdentity;
  const name = fallbackName?.trim() || current.userName?.trim() || current.userEmail?.trim() || '';
  return {
    id: 'local-config',
    name,
    userName: current.userName ?? '',
    userEmail: current.userEmail ?? '',
    color: 'info',
    icon: 'user',
  };
};
