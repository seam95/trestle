import { describe, expect, test } from 'bun:test';
import {
  isPathWithinProject,
  resolveWorktreeGroupLabel,
  toggleCollapsedParentKey,
} from './utils';

describe('resolveWorktreeGroupLabel', () => {
  test('names a worktree listed without a branch after the branch it has now', () => {
    const detached = { label: 'drop-helpers-wt', name: 'drop-helpers-wt', branch: '' };
    expect(resolveWorktreeGroupLabel(detached, 'chore/drop-helpers-wt', 'folder')).toBe('chore/drop-helpers-wt');
    expect(resolveWorktreeGroupLabel(detached, null, 'folder')).toBe('drop-helpers-wt');
  });

  test('follows a branch switch and keeps a label that names something else', () => {
    expect(resolveWorktreeGroupLabel({ label: 'feature', branch: 'feature' }, 'feature-2', 'folder')).toBe('feature-2');
    expect(resolveWorktreeGroupLabel({ label: 'review', branch: 'feature' }, 'feature-2', 'folder')).toBe('review');
    expect(resolveWorktreeGroupLabel({}, null, 'folder')).toBe('folder');
  });
});

describe('isPathWithinProject', () => {
  test('matches child directories for root projects', () => {
    expect(isPathWithinProject('/workspace/app', '/')).toBe(true);
    expect(isPathWithinProject('c:\\Users\\Developer', 'C:/')).toBe(true);
    expect(isPathWithinProject('D:/Users/Developer', 'C:/')).toBe(false);
    expect(isPathWithinProject('//?/C:/Users/Developer', '//?/C:/')).toBe(true);
    expect(isPathWithinProject('//Server/Share/Project', '//Server/Share')).toBe(true);
    expect(isPathWithinProject('//Server/Share2/Project', '//Server/Share')).toBe(false);
  });

  test('matches exact project directories', () => {
    expect(isPathWithinProject('/workspace/app', '/workspace/app')).toBe(true);
  });

  test('does not match sibling directory prefixes', () => {
    expect(isPathWithinProject('/workspace/app2', '/workspace/app')).toBe(false);
  });

  test('returns false when directory is null', () => {
    expect(isPathWithinProject(null, '/workspace/app')).toBe(false);
  });

  test('returns false when projectPath is null', () => {
    expect(isPathWithinProject('/workspace/app', null)).toBe(false);
  });

  test('matches deep child directories', () => {
    expect(isPathWithinProject('/workspace/app/sub/dir', '/workspace/app')).toBe(true);
  });
});

describe('parent collapse state', () => {
  const recentKey = 'recent:active:parent-a';
  const projectKey = 'project:active:parent-a';

  test('collapses and re-expands a parent', () => {
    const collapsed = toggleCollapsedParentKey(new Set(), recentKey);
    expect(collapsed).toEqual(new Set([recentKey]));
    expect(toggleCollapsedParentKey(collapsed, recentKey)).toEqual(new Set());
  });

  test('touches only the key in its render context', () => {
    const recentCollapsed = new Set([recentKey]);
    const both = toggleCollapsedParentKey(recentCollapsed, projectKey);

    expect(toggleCollapsedParentKey(both, projectKey)).toEqual(new Set([recentKey]));
  });
});
