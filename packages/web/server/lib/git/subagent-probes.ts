import { createGit } from './service.js';

export async function headCommit(directory: string): Promise<string> {
  const git = await createGit(directory);
  return (await git.raw(['rev-parse', '--verify', '--end-of-options', 'HEAD^{commit}'])).trim();
}

export async function branchCommit(directory: string, branch: string): Promise<string | null> {
  const git = await createGit(directory);
  try {
    return (await git.raw(['rev-parse', '--verify', '--end-of-options', `refs/heads/${branch}^{commit}`])).trim();
  } catch {
    return null;
  }
}

export async function hasChangesOrCommits(directory: string, baseCommit: string): Promise<boolean> {
  const git = await createGit(directory);
  const status = await git.raw(['status', '--porcelain', '--ignored']);
  if (status.trim().length > 0) return true;
  const count = await git.raw(['rev-list', '--count', `${baseCommit}..HEAD`]);
  return Number.parseInt(count.trim(), 10) > 0;
}
