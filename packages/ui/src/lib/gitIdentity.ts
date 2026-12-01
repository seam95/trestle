import type { GitAPI, GitIdentityProfile } from '@/lib/api/types';
import { identityTransport } from '@/lib/api/git-identity';
import { getRuntimeKey } from '@/lib/runtime-switch';

export type RemoteTraits = {
  host: string | null;
  ssh: boolean;
  https: boolean;
  sshPort: number | null;
};

export const remoteTraits = (remoteUrl: string | null | undefined): RemoteTraits => {
  const value = String(remoteUrl || '').trim();
  if (!value) return { host: null, ssh: false, https: false, sshPort: null };
  try {
    const url = new URL(value);
    const sshPort = url.protocol === 'ssh:' ? Number(url.port || 22) : null;
    return {
      host: url.hostname.toLowerCase() || null,
      ssh: url.protocol === 'ssh:',
      https: url.protocol === 'http:' || url.protocol === 'https:',
      sshPort,
    };
  } catch {
    const scp = value.match(/^(?:[^@/]+@)?([^:/]+):(.+)$/);
    if (scp) return { host: (scp[1] ?? '').toLowerCase() || null, ssh: true, https: false, sshPort: 22 };
    return { host: null, ssh: false, https: false, sshPort: null };
  }
};

export type IdentityApplicability =
  | { applicable: true }
  | { applicable: false; reason: 'host'; host: string }
  | { applicable: false; reason: 'scheme'; scheme: 'https' | 'ssh' };

export const identityApplicability = (
  identity: Pick<GitIdentityProfile, 'transport'>,
  remote: RemoteTraits,
): IdentityApplicability => {
  const transport = identityTransport(identity);
  if ((transport === 'anonymous' || transport === 'system') && remote.ssh) return { applicable: true };
  if (transport === 'ssh' && !remote.ssh) return { applicable: false, reason: 'scheme', scheme: 'ssh' };
  return { applicable: true };
};

type ApplyIdentityOutcome =
  | { status: 'applied' }
  | { status: 'failed'; reason: 'author' | 'runtime' };

type ApplyIdentityGit = Pick<GitAPI, 'setGitIdentity'>;

export const applyIdentityToRepository = async (
  { directory, identity }: { directory: string; identity: GitIdentityProfile; remoteName?: string | null },
  dependency: ApplyIdentityGit | { git: ApplyIdentityGit; runtimeKey?: () => string },
): Promise<ApplyIdentityOutcome> => {
  const git = 'git' in dependency ? dependency.git : dependency;
  const runtimeKey = 'git' in dependency ? dependency.runtimeKey ?? getRuntimeKey : getRuntimeKey;
  const captured = runtimeKey();
  try {
    const result = await git.setGitIdentity?.(directory, identity.id);
    if (!result) return { status: 'failed', reason: 'runtime' };
    if (runtimeKey() !== captured) return { status: 'failed', reason: 'runtime' };
    return result.success ? { status: 'applied' } : { status: 'failed', reason: 'author' };
  } catch {
    return { status: 'failed', reason: 'runtime' };
  }
};

export const GLOBAL_IDENTITY_ID = 'global';

export const isSshRemoteUrl = (remoteUrl: string): boolean => {
  const value = remoteUrl.trim();
  if (value.startsWith('ssh://')) return true;
  return !value.includes('://') && /^(?:[^@/:\s]+@)?[^/:\s]+:[^\s]+$/.test(value);
};

export const identityDisplayName = (
  profile: { id: string; name: string } | null | undefined,
  t: (key: 'gitView.identity.system') => string = () => 'System',
): string => {
  if (!profile) return '';
  return profile.id === GLOBAL_IDENTITY_ID ? t('gitView.identity.system') : profile.name;
};

export const describeIdentityApplicability = (
  applicability: IdentityApplicability,
  t: (key: 'gitView.identity.unavailableHost' | 'gitView.identity.unavailableNeedsHttps' | 'gitView.identity.unavailableNeedsSsh', params?: Record<string, string>) => string,
): string => {
  if (applicability.applicable) return '';
  if (applicability.reason === 'host') return t('gitView.identity.unavailableHost', { host: applicability.host });
  return t(applicability.scheme === 'ssh' ? 'gitView.identity.unavailableNeedsSsh' : 'gitView.identity.unavailableNeedsHttps');
};

export const selectableIdentities = <T extends { id: string }>(
  profiles: T[],
  systemIdentity: T | null | undefined,
  isComplete: (profile: T) => boolean,
): T[] => {
  const unique = new Map<string, T>();
  if (systemIdentity) unique.set(systemIdentity.id, systemIdentity);
  for (const profile of profiles) {
    if (profile.id !== GLOBAL_IDENTITY_ID && isComplete(profile)) unique.set(profile.id, profile);
  }
  return [...unique.values()];
};

export const activeIdentityFor = <T extends { id: string; userName: string; userEmail: string }>(
  profiles: T[],
  systemIdentity: T | null | undefined,
  author: { userName?: string | null; userEmail?: string | null } | null | undefined,
  fromAuthor: (author: { userName: string; userEmail: string }) => T,
): T | null => {
  const userName = author?.userName ?? '';
  const userEmail = author?.userEmail ?? '';
  if (!userName || !userEmail) return systemIdentity ?? null;
  const signedAs = (profile: T) => profile.userName === userName && profile.userEmail === userEmail;
  const stored = profiles.find(signedAs);
  if (stored) return stored;
  if (systemIdentity && signedAs(systemIdentity)) return systemIdentity;
  return fromAuthor({ userName, userEmail });
};

export const proposeIdentityForHost = <T extends { id: string }>(
  identities: T[],
  _host: string | null,
  defaultIdentityId?: string | null,
): T | null => {
  const preferred = defaultIdentityId?.trim();
  return (preferred ? identities.find((identity) => identity.id === preferred) : undefined)
    || identities.find((identity) => identity.id === GLOBAL_IDENTITY_ID)
    || identities[0]
    || null;
};
