import path from 'node:path';

export interface RepoIdentity {
  root: string;
  id: string;
}

export interface PackageIdentityContext {
  directory?: string;
  repoIdentity?: (directory: string) => RepoIdentity | null;
}

function npmIdentity(source: string): string {
  const spec = source.slice('npm:'.length);
  const at = spec.lastIndexOf('@');
  return at > 0 ? `npm:${spec.slice(0, at)}` : `npm:${spec}`;
}

function gitIdentity(source: string): string {
  let value = source.slice('git:'.length).replace(/^git\+/, '');
  const ref = value.lastIndexOf('@');
  if (ref > value.lastIndexOf('/')) value = value.slice(0, ref);
  value = value
    .replace(/\.git$/, '')
    .replace(/^https?:\/\//, '')
    .replace(/^ssh:\/\/git@/, '')
    .replace(/^git@([^:]+):/, '$1/');
  return `git:${value}`;
}

function localIdentity(source: string, context: PackageIdentityContext): string {
  const raw = source.startsWith('local:') ? source.slice('local:'.length) : source;
  const absolute = context.directory === undefined ? path.resolve(raw) : path.resolve(context.directory, raw);
  const repo = context.repoIdentity?.(absolute);
  if (!repo) return `local:${absolute}`;
  return `local:${repo.id}:${path.relative(repo.root, absolute).split(path.sep).join('/')}`;
}

export function packageIdentity(source: string, context: PackageIdentityContext = {}): string {
  const value = source.trim();
  if (value.startsWith('npm:')) return npmIdentity(value);
  if (value.startsWith('git:')) return gitIdentity(value);
  if (value.startsWith('local:') || value.startsWith('.') || value.startsWith('/')) {
    return localIdentity(value, context);
  }
  return value;
}

export function samePackage(left: string, right: string, context: PackageIdentityContext = {}): boolean {
  return packageIdentity(left, context) === packageIdentity(right, context);
}
