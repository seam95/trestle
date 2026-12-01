import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createGitCredentialResolver,
  createSshCredentialReference,
  gitLfsCredentialEndpointAliases,
  normalizeGitRemoteEndpoint,
  parseGitCredentialReference,
} from './credential-resolver.js';

const execFileAsync = promisify(execFile);
const temporaryDirectories = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })));
});

describe('Git credential resolver', () => {
  it('round trips a managed SSH reference and rejects every other reference shape', () => {
    expect(parseGitCredentialReference(createSshCredentialReference('key-one')))
      .toEqual({ version: 1, transport: 'ssh', keyId: 'key-one' });
    for (const reference of [
      'ocgit:v2:https:gitlab:https%3A%2F%2Fexample.com:credential:1:user',
      'ocgit:v1:https:key-one',
      'ocgit:v1:ssh:',
      'ocgit:v2:ssh:key-one',
      'ocgit:v1:ssh:key%20one',
    ]) {
      expect(() => parseGitCredentialReference(reference)).toThrow();
    }
  });

  it('derives the git-lfs repository-path alias only from /info/lfs endpoints', () => {
    expect(gitLfsCredentialEndpointAliases({ protocol: 'https', host: 'github.com', port: 443, path: 'owner/repo.git/info/lfs' }))
      .toEqual([{ protocol: 'https', host: 'github.com', port: 443, path: 'owner/repo.git' }]);
    expect(gitLfsCredentialEndpointAliases({ protocol: 'https', host: 'github.com', port: 443, path: 'owner/repo.git' }))
      .toEqual([]);
    expect(() => gitLfsCredentialEndpointAliases({ protocol: 'http', host: 'github.com', port: 80, path: 'owner/repo.git/info/lfs' }))
      .not.toThrow();
  });

  it('returns only an anonymous marker without credential lookup and rejects credential fields or SSH', async () => {
    const lookupManagedSshKey = vi.fn();
    const resolver = createGitCredentialResolver({ lookupManagedSshKey });
    const endpoint = { protocol: 'https', host: 'example.com', path: 'owner/repository.git' };

    await expect(resolver.resolve({ mode: 'anonymous', endpoint, operationId: 'git_one' }))
      .resolves.toEqual({ mode: 'anonymous' });
    for (const extra of [{ credentialId: 'secret' }, { credentialId: undefined }, { unexpected: true }]) {
      await expect(resolver.resolve({ mode: 'anonymous', endpoint, operationId: 'git_one', ...extra }))
        .rejects.toThrow('credential-free HTTPS');
    }
    for (const remote of ['http://example.com/owner/repository.git', 'ssh://example.com/owner/repository.git']) {
      await expect(resolver.resolve({ mode: 'anonymous', endpoint: normalizeGitRemoteEndpoint(remote), operationId: 'git_one' }))
        .rejects.toThrow('credential-free HTTPS');
    }
    expect(lookupManagedSshKey).not.toHaveBeenCalled();
  });

  it('normalizes HTTPS, ssh URLs, and scp-style remotes to exact credential endpoints', () => {
    expect(normalizeGitRemoteEndpoint('https://example.com/owner/repository.git')).toEqual({
      protocol: 'https', host: 'example.com', port: 443, path: 'owner/repository.git',
    });
    expect(normalizeGitRemoteEndpoint('ssh://git@example.com:2222/owner/repository.git')).toEqual({
      protocol: 'ssh', host: 'example.com', port: 2222, path: 'owner/repository.git',
    });
    expect(normalizeGitRemoteEndpoint('git@example.com:owner/repository.git')).toEqual({
      protocol: 'ssh', host: 'example.com', port: 22, path: 'owner/repository.git',
    });
    for (const value of ['https://user:secret@example.com/owner/repository.git',
      'https://example.com/owner/repository.git?token=secret', 'not a URL']) {
      expect(() => normalizeGitRemoteEndpoint(value)).toThrow();
    }
  });

  it('returns no credential for system mode', async () => {
    const resolver = createGitCredentialResolver();
    await expect(resolver.resolve({ mode: 'system' })).resolves.toEqual({ mode: 'system' });
  });

  it('requires the managed SSH key inventory for managed transport', async () => {
    await expect(createGitCredentialResolver().resolve({
      mode: 'managed',
      credentialId: createSshCredentialReference('key-one'),
      endpoint: { protocol: 'ssh', host: 'git.example.com', path: 'owner/repo.git' },
      operationId: 'git_one',
    })).rejects.toThrow('Managed SSH credentials are unavailable');
    await expect(createGitCredentialResolver({ lookupManagedSshKey: async () => null }).resolve({
      mode: 'managed',
      credentialId: createSshCredentialReference('key-one'),
      endpoint: { protocol: 'https', host: 'git.example.com', path: 'owner/repo.git' },
      operationId: 'git_one',
    })).rejects.toThrow('Managed SSH credential requires SSH');
  });

  it('realpaths and verifies an unencrypted managed SSH key fingerprint', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-git-key-'));
    temporaryDirectories.push(directory);
    const keyPath = path.join(directory, 'id_ed25519');
    await execFileAsync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', keyPath]);
    const { stdout } = await execFileAsync('ssh-keygen', ['-lf', `${keyPath}.pub`, '-E', 'sha256']);
    const fingerprint = stdout.match(/\bSHA256:[A-Za-z0-9+/]+={0,2}\b/)[0];
    const snapshotRoot = path.join(directory, 'snapshots');
    const lookupManagedSshKey = vi.fn(async () => ({ id: 'key-one', privateKeyPath: keyPath, fingerprint }));
    const resolver = createGitCredentialResolver({ lookupManagedSshKey, snapshotRoot });

    const snapshot = await resolver.resolve({
      mode: 'managed',
      credentialId: createSshCredentialReference('key-one'),
      endpoint: { protocol: 'ssh', host: 'git.example.com', path: 'owner/repo.git' },
      operationId: 'git_one',
    });
    expect(lookupManagedSshKey).toHaveBeenCalledWith('key-one');
    expect(snapshot).toMatchObject({
      mode: 'managed',
      transport: 'ssh',
      key: { sourcePath: await fs.realpath(keyPath), fingerprint },
      allowedEndpoint: { protocol: 'ssh', host: 'git.example.com', port: 22, path: 'owner/repo.git' },
    });
    expect(snapshot.key.privateKeyPath).toBe(path.join(snapshotRoot, 'git_one.key'));
    expect((await fs.stat(snapshot.key.privateKeyPath)).mode & 0o777).toBe(0o600);
    await snapshot.key.cleanup();
    await expect(fs.stat(snapshot.key.privateKeyPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects mismatched and encrypted SSH keys without trying another key', async () => {
    const executeFile = vi.fn(async () => ({ stdout: 'ssh-ed25519 public' }));
    executeFile.mockResolvedValueOnce({ stdout: 'ssh-ed25519 public' });
    executeFile.mockResolvedValueOnce({ stdout: `256 SHA256:${'d'.repeat(43)} comment (ED25519)` });
    const lookupManagedSshKey = vi.fn(async () => ({ id: 'only-key', privateKeyPath: '/keys/selected', fingerprint: `SHA256:${'s'.repeat(43)}` }));
    const sourceStats = { dev: 1n, ino: 2n, size: 64n, mode: 0o600n, mtimeNs: 3n, ctimeNs: 4n, isFile: () => true };
    const snapshotStats = { dev: 5, ino: 6 };
    const sourceHandle = { stat: vi.fn(async () => sourceStats), readFile: vi.fn(async () => Buffer.from('-----BEGIN OPENSSH PRIVATE KEY-----\nfixture')),
      close: vi.fn(async () => {}) };
    const snapshotHandle = { writeFile: vi.fn(async () => {}), stat: vi.fn(async () => snapshotStats), chmod: vi.fn(async () => {}),
      close: vi.fn(async () => {}) };
    const resolver = createGitCredentialResolver({
      lookupManagedSshKey,
      realpath: async (value) => value,
      executeFile,
      fsImpl: {
        mkdir: vi.fn(async () => {}),
        chmod: vi.fn(async () => {}),
        lstat: vi.fn(async () => ({ isDirectory: () => true, isSymbolicLink: () => false })),
        open: vi.fn(async (filePath) => filePath === '/keys/selected' ? sourceHandle : snapshotHandle),
        stat: vi.fn(async () => snapshotStats),
        rm: vi.fn(async () => {}),
      },
      snapshotRoot: '/snapshots',
    });
    const input = {
      mode: 'managed',
      credentialId: createSshCredentialReference('only-key'),
      endpoint: { protocol: 'ssh', host: 'git.example.com', path: 'owner/repo.git' },
      operationId: 'git_one',
    };
    await expect(resolver.resolve(input)).rejects.toThrow('fingerprint does not match');
    expect(lookupManagedSshKey).toHaveBeenCalledTimes(1);
    expect(executeFile).toHaveBeenNthCalledWith(1, 'ssh-keygen', ['-y', '-P', '', '-f', '/snapshots/git_one.key'], expect.any(Object));

    executeFile.mockReset();
    executeFile.mockRejectedValueOnce(new Error('passphrase required'));
    await expect(resolver.resolve(input)).rejects.toThrow('encrypted or unverifiable');
    expect(executeFile).toHaveBeenCalledTimes(1);
  });

  it('removes an owned SSH snapshot when mode hardening fails', async () => {
    const rm = vi.fn(async () => {});
    const sourceHandle = {
      stat: vi.fn(async () => ({ dev: 1n, ino: 2n, size: 64n, mode: 0o600n, mtimeNs: 3n, ctimeNs: 4n, isFile: () => true })),
      readFile: vi.fn(async () => Buffer.from('-----BEGIN OPENSSH PRIVATE KEY-----\nfixture')),
      close: vi.fn(async () => {}),
    };
    const snapshotHandle = {
      writeFile: vi.fn(async () => {}), stat: vi.fn(async () => ({ dev: 3, ino: 4 })),
      chmod: vi.fn(async () => { throw new Error('chmod failed'); }), close: vi.fn(async () => {}),
    };
    const resolver = createGitCredentialResolver({
      lookupManagedSshKey: async () => ({
        id: 'only-key', privateKeyPath: '/keys/source', fingerprint: `SHA256:${'s'.repeat(43)}`,
      }),
      realpath: async (value) => value,
      fsImpl: {
        mkdir: vi.fn(async () => {}),
        lstat: vi.fn(async () => ({ isDirectory: () => true, isSymbolicLink: () => false })),
        chmod: vi.fn(async () => {}),
        open: vi.fn(async (filePath) => filePath === '/keys/source' ? sourceHandle : snapshotHandle),
        stat: vi.fn(async () => ({ dev: 3, ino: 4 })),
        rm,
      },
      snapshotRoot: '/snapshots',
    });

    await expect(resolver.resolve({
      mode: 'managed',
      credentialId: createSshCredentialReference('only-key'),
      endpoint: { protocol: 'ssh', host: 'git.example.com', path: 'owner/repo.git' },
      operationId: 'git_one',
    })).rejects.toThrow('snapshot failed');
    expect(rm).toHaveBeenCalledWith('/snapshots/git_one.key', { force: true });
  });
});
