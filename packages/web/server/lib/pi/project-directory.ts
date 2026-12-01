import fs from 'node:fs';
import path from 'node:path';

export function normalizeDirectory(directory: string): string {
  try {
    return fs.realpathSync(directory);
  } catch {
    return path.resolve(directory);
  }
}

export function isPathUnder(child: string, parent: string): boolean {
  const relative = path.relative(normalizeDirectory(parent), normalizeDirectory(child));
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function readRegularFileText(filePath: string): string | null {
  try {
    const info = fs.lstatSync(filePath);
    if (info.isSymbolicLink() || !info.isFile()) return null;
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function resolvePrimaryWorktreeRoot(checkoutRoot: string): string | null {
  const gitPath = path.join(checkoutRoot, '.git');
  const gitText = readRegularFileText(gitPath);
  if (gitText === null) return null;

  const match = /^gitdir:\s*(.+)$/m.exec(gitText);
  if (!match?.[1]) return null;

  const gitDir = normalizeDirectory(path.resolve(checkoutRoot, match[1].trim()));
  const commonRaw = readRegularFileText(path.join(gitDir, 'commondir'));
  const backRaw = readRegularFileText(path.join(gitDir, 'gitdir'));
  if (commonRaw === null || backRaw === null) return null;

  const commonDir = normalizeDirectory(path.resolve(gitDir, commonRaw.trim()));
  if (path.basename(commonDir) !== '.git') return null;

  try {
    if (!fs.statSync(commonDir).isDirectory()) return null;
  } catch {
    return null;
  }

  const worktreesRoot = `${path.join(commonDir, 'worktrees')}${path.sep}`;
  if (!gitDir.startsWith(worktreesRoot)) return null;

  const backLink = normalizeDirectory(path.resolve(gitDir, backRaw.trim()));
  if (backLink !== normalizeDirectory(gitPath)) return null;

  return normalizeDirectory(path.dirname(commonDir));
}

export function resolveProjectStorageDirectory(directory: string): string {
  const normalized = normalizeDirectory(directory);
  let current = normalized;

  while (true) {
    const gitPath = path.join(current, '.git');
    let info: fs.Stats | null = null;
    try {
      info = fs.lstatSync(gitPath);
    } catch {
      info = null;
    }

    if (info !== null) {
      if (info.isSymbolicLink() || !info.isFile()) return normalized;
      const primaryRoot = resolvePrimaryWorktreeRoot(current);
      if (primaryRoot === null) return normalized;
      const relative = path.relative(current, normalized);
      return relative === '' ? primaryRoot : path.join(primaryRoot, relative);
    }

    const parent = path.dirname(current);
    if (parent === current) return normalized;
    current = parent;
  }
}

export function sameProjectStorageDirectory(left: string, right: string): boolean {
  return resolveProjectStorageDirectory(left) === resolveProjectStorageDirectory(right);
}
