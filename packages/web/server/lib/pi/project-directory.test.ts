import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import {
  normalizeDirectory,
  resolveProjectStorageDirectory,
  sameProjectStorageDirectory,
} from './project-directory.js';

let root = '';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const createRepoWithWorktree = () => {
  const primary = path.join(root, 'primary');
  const worktree = path.join(root, 'feature-wt');
  fs.mkdirSync(primary, { recursive: true });
  git(primary, 'init');
  git(primary, 'config', 'user.email', 'test@example.com');
  git(primary, 'config', 'user.name', 'Test User');
  fs.writeFileSync(path.join(primary, 'README.md'), '# repo\n');
  git(primary, 'add', 'README.md');
  git(primary, 'commit', '-m', 'init');
  git(primary, 'worktree', 'add', '-b', 'feature/wt', worktree);
  return {
    primary: fs.realpathSync(primary),
    worktree: fs.realpathSync(worktree),
  };
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-proj-dir-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('project storage directory resolution', () => {
  test('maps a linked worktree and its subdirectories to the primary worktree', () => {
    const { primary, worktree } = createRepoWithWorktree();
    const nestedPrimary = path.join(primary, 'packages', 'app');
    const nestedWorktree = path.join(worktree, 'packages', 'app');
    fs.mkdirSync(nestedPrimary, { recursive: true });
    fs.mkdirSync(nestedWorktree, { recursive: true });

    expect(resolveProjectStorageDirectory(primary)).toBe(primary);
    expect(resolveProjectStorageDirectory(nestedPrimary)).toBe(nestedPrimary);
    expect(resolveProjectStorageDirectory(worktree)).toBe(primary);
    expect(resolveProjectStorageDirectory(nestedWorktree)).toBe(nestedPrimary);
    expect(sameProjectStorageDirectory(primary, worktree)).toBe(true);
    expect(sameProjectStorageDirectory(nestedPrimary, nestedWorktree)).toBe(true);
  });

  test('refuses a forged .git file whose worktree metadata does not point back', () => {
    const { primary, worktree } = createRepoWithWorktree();
    const forged = path.join(root, 'forged');
    fs.mkdirSync(forged, { recursive: true });
    const gitdirLine = fs.readFileSync(path.join(worktree, '.git'), 'utf8').trim();
    fs.writeFileSync(path.join(forged, '.git'), `${gitdirLine}\n`);

    const resolvedForged = normalizeDirectory(forged);
    expect(resolveProjectStorageDirectory(forged)).toBe(resolvedForged);
    expect(sameProjectStorageDirectory(primary, forged)).toBe(false);
  });

  test('keeps non-git directories and submodule-style .git files unchanged', () => {
    const plain = path.join(root, 'plain');
    fs.mkdirSync(plain, { recursive: true });
    expect(resolveProjectStorageDirectory(plain)).toBe(normalizeDirectory(plain));

    const submodule = path.join(root, 'submodule');
    const moduleGitDir = path.join(root, 'modules', 'sub');
    fs.mkdirSync(submodule, { recursive: true });
    fs.mkdirSync(moduleGitDir, { recursive: true });
    fs.writeFileSync(path.join(submodule, '.git'), `gitdir: ${moduleGitDir}\n`);

    expect(resolveProjectStorageDirectory(submodule)).toBe(normalizeDirectory(submodule));
  });
});
