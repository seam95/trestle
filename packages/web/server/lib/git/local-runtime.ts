import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fingerprintRemoteUrl, isDiskPathRemoteUrl, redactRemoteUrl } from '../shared/url-redaction.js';
import { createGitCredentialResolver, normalizeGitRemoteEndpoint } from './credential-resolver.js';
import { createManagedSshInventory } from './credentials.js';
import { getProfile, toPublicGitIdentityProfile } from './identity-storage.js';
import { createGitNetworkOperationStore } from './network-operation-storage.js';
import { createNetworkOperations, createTrustedDirectoriesConfig } from './network-operations.js';
import { getGlobalIdentity, getLocalGitIdentityProfileId, getRepositoryRemoteUrls, isGitRepository, resolveGitBinary, resolveRepositoryGitPaths, setLocalIdentity } from './service.js';
import { createManagedSshCredentialStore } from './ssh-credential-storage.js';
import { createSshPassphraseStore } from './ssh-passphrase-store.js';
import { readEffectiveGitTransportRevision } from './transport-config.js';
import type { NetworkOperationsOptions } from './network-execution-contracts.js';
import type { TransportAuthority, TransportContext } from './network-plan-contracts.js';

type LocalGitOptions = {
  dataDir?: string;
  gitBinary?: string;
  onCheckoutHydrated?: NonNullable<Parameters<typeof createNetworkOperations>[0]>['onCheckoutHydrated'];
};

type NetworkEndpoint = { displayUrl: string; fingerprint: string; transportMode: TransportAuthority['transportMode'] };
type LocalGitRuntime = {
  networkOperations: ReturnType<typeof createNetworkOperations>;
  managedSshInventory: ReturnType<typeof createManagedSshInventory>;
  credentialResolver: ReturnType<typeof createGitCredentialResolver>;
  readNetworkContext(directory: string): Promise<{
    repositoryId: string;
    bindingRevision: 0;
    configRevision: string;
    remotes: { name: string; fetch: NetworkEndpoint; push: NetworkEndpoint }[];
  }>;
};

const digest = (value: string) => createHash('sha256').update(value).digest('base64url');
const conflict = (code: string, message: string) => Object.assign(new Error(message), { code, status: 409 });

export function createLocalGitRuntime({
  dataDir = path.resolve(process.env.PIALO_DATA_DIR || path.join(os.homedir(), '.config', 'pialo')),
  gitBinary = resolveGitBinary(),
  onCheckoutHydrated,
}: LocalGitOptions = {}): LocalGitRuntime {
  const store = createManagedSshCredentialStore({ filePath: path.join(dataDir, 'git-ssh-credentials.json') });
  const passphrases = createSshPassphraseStore({ filePath: path.join(dataDir, 'git-ssh-passphrases.json') });
  const snapshotRoot = path.join(dataDir, 'git-ssh-operation-keys');
  const passphraseOptions = { passphrases };
  const managedSshInventory = createManagedSshInventory({
    store, snapshotRoot, ...passphraseOptions,
    discoveryRoot: path.join(os.homedir(), '.ssh'),
    managedKeyRoot: path.join(dataDir, 'git-ssh-private-keys'),
  });
  const credentialResolver = createGitCredentialResolver({ lookupManagedSshKey: store.lookup, snapshotRoot, ...passphraseOptions });

  const readRepository = async (directory: string) => {
    const paths = await resolveRepositoryGitPaths(directory);
    if (!paths.supported || (!paths.bare && !(await isGitRepository(directory, { failOnGitError: true })))) {
      throw conflict('STALE_REPOSITORY', 'Git repository is unavailable');
    }
    const commonDirectory = await fs.realpath(paths.commonDirectory);
    const { dev, ino, birthtimeNs } = await fs.stat(commonDirectory, { bigint: true });
    const repositoryId = `repo_${digest(JSON.stringify([commonDirectory, String(dev), String(ino), String(birthtimeNs)]))}`;
    const [addresses, identityId] = await Promise.all([getRepositoryRemoteUrls(directory), getLocalGitIdentityProfileId(directory)]);
    const stored = identityId ? getProfile(identityId) : null;
    if (identityId && !stored) {
      throw Object.assign(new Error('Selected Git identity is unavailable'), { code: 'AUTHENTICATION_REQUIRED', status: 401 });
    }
    const profile = stored ? toPublicGitIdentityProfile(stored) : null;
    const endpoint = (url: string) => {
      const displayUrl = redactRemoteUrl(url);
      let protocol;
      try { protocol = normalizeGitRemoteEndpoint(displayUrl).protocol; }
      catch { return null; }
      if (!displayUrl || (profile?.transport === 'anonymous' && protocol !== 'https')) return null;
      const credentialId = protocol === 'ssh' && profile?.transport === 'ssh' ? profile.sshCredentialId : undefined;
      const transportMode = profile?.transport === 'anonymous' ? 'anonymous' : credentialId ? 'managed' : 'system';
      return { url, displayUrl, fingerprint: fingerprintRemoteUrl(url), transportMode, credentialId } as const;
    };
    const remotes = addresses.flatMap(({ name, fetchUrl, pushUrl }) => {
      if (isDiskPathRemoteUrl(fetchUrl) || isDiskPathRemoteUrl(pushUrl)) return [];
      const fetch = endpoint(fetchUrl);
      const push = endpoint(pushUrl);
      return fetch && push ? [{ name, fetch, push }] : [];
    });
    const configRevision = digest(JSON.stringify([repositoryId, identityId, profile?.transport, profile?.sshCredentialId,
      remotes.map(({ name, fetch, push }) => [name, fetch.fingerprint, push.fingerprint])]));
    return { repositoryId, configRevision, remotes };
  };

  const readNetworkContext: LocalGitRuntime['readNetworkContext'] = async (directory) => {
    const { remotes, ...authority } = await readRepository(directory);
    const display = ({ displayUrl, fingerprint, transportMode }: (typeof remotes)[number]['fetch']) => ({ displayUrl, fingerprint, transportMode });
    return { ...authority, bindingRevision: 0, remotes: remotes.map(({ name, fetch, push }) => ({ name, fetch: display(fetch), push: display(push) })) };
  };

  const validateGitTransportContext = async (input: TransportContext): Promise<TransportAuthority> => {
    const { repositoryId, configRevision, remotes } = await readRepository(input.directory);
    if (input.repositoryId !== repositoryId) throw conflict('STALE_REPOSITORY', 'Git repository authority changed');
    if (input.bindingRevision !== 0 || input.configRevision !== configRevision) throw conflict('STALE_CONFIG', 'Git repository configuration changed');
    const remote = remotes.find(({ name }) => name === input.remote)?.[input.endpointKind];
    if (!remote) throw conflict('REMOTE_CHANGED', 'Git remote changed');
    const authority: TransportAuthority = {
      endpoint: remote.url,
      endpointFingerprint: remote.fingerprint,
      transportMode: remote.transportMode,
      transportRevision: await readEffectiveGitTransportRevision(input.directory, { gitBinary }),
    };
    if (remote.credentialId) authority.credentialId = remote.credentialId;
    return authority;
  };

  const validateGitIdentity = async (id: string) => {
    const profile = id === 'global' ? await getGlobalIdentity() : getProfile(id);
    if (!profile?.userName || !profile.userEmail) throw new Error('Git identity profile is unavailable');
    return { ...profile, userName: profile.userName, userEmail: profile.userEmail };
  };
  const networkOptions: NetworkOperationsOptions = {
    gitBinary, validateGitTransportContext, credentialResolver, validateGitIdentity,
    resolveAuxiliaryTransport: async (plan, endpoint) => {
      if (!plan.parentEndpoint || !plan.parentRemoteName) return null;
      const directory = plan.repositoryAuthority?.directory ?? plan.authorityDirectory ?? plan.directory;
      const { repositoryId, configRevision, remotes } = await readRepository(directory);
      if (plan.repositoryAuthority && (plan.repositoryAuthority.repositoryId !== repositoryId
        || plan.repositoryAuthority.configRevision !== configRevision)) return null;
      const parent = remotes.find(({ name }) => name === plan.parentRemoteName)?.fetch;
      if (!parent || parent.url !== plan.parentEndpoint) return null;
      const child = normalizeGitRemoteEndpoint(endpoint);
      const { transportMode, credentialId } = parent;
      if (transportMode !== 'system') {
        const source = normalizeGitRemoteEndpoint(parent.url);
        if (child.protocol !== source.protocol || child.host !== source.host || child.port !== source.port) return null;
      }
      const transportRevision = await readEffectiveGitTransportRevision(directory, { gitBinary });
      return { transportMode, credentialId, transportRevision };
    },
    validateManagedSshCredential: managedSshInventory.assertAvailable,
    applyGitIdentity: async (directory, id) => {
      const profile = await validateGitIdentity(id);
      await setLocalIdentity(directory, profile, id === 'global' ? undefined : id);
    },
    runtimeIdentity: { id: `server_${randomUUID()}`, platform: process.env.PIALO_RUNTIME === 'desktop' ? 'desktop' : 'web' },
    operationStore: createGitNetworkOperationStore({ filePath: path.join(dataDir, 'git-network-operations.json') }),
    trustedDirectoriesConfig: createTrustedDirectoriesConfig({ gitBinary }),
  };
  if (onCheckoutHydrated) networkOptions.onCheckoutHydrated = onCheckoutHydrated;
  const networkOperations = createNetworkOperations(networkOptions);
  return { networkOperations, managedSshInventory, credentialResolver, readNetworkContext };
}
