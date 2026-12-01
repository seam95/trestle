import { describe, expect, test } from 'bun:test';
import { commandMatchesSearch, mergeCommandAutocompleteItems, rankCommandAutocompleteItems } from '../commandAutocompleteItems';

interface Item {
  name: string;
  source: 'pialo' | 'pi' | 'builtin' | 'extension' | 'prompt' | 'skill';
  description?: string;
  searchAliases?: string[];
  isBuiltIn?: boolean;
}

describe('mergeCommandAutocompleteItems', () => {
  test('built-ins win collisions with commands without losing search aliases', () => {
    const builtIn: Item = {
      name: 'summary',
      source: 'pialo',
      description: 'Summarize this session',
      isBuiltIn: true,
    };
    const command: Item = {
      name: 'summary',
      source: 'pi',
      description: 'Plugin session digest',
    };

    const merged = mergeCommandAutocompleteItems([builtIn], [command]);

    expect(merged).toEqual([{
      ...builtIn,
      searchAliases: ['Plugin session digest'],
    }]);
    expect(commandMatchesSearch(merged[0], 'plugin digest')).toBe(true);
  });

  test('the host built-ins win collisions with custom commands', () => {
    const custom: Item = { name: 'review', source: 'pi', description: 'Custom review' };
    const builtIn: Item = {
      name: 'review',
      source: 'pi',
      description: 'Review workspace changes',
      isBuiltIn: true,
    };

    expect(mergeCommandAutocompleteItems([], [custom, builtIn])).toEqual([{
      ...builtIn,
      searchAliases: ['Custom review'],
    }]);
  });

  test('keeps a case-distinct command when the built-in is disabled', () => {
    const builtIn: Item = { name: 'init', source: 'pialo', isBuiltIn: true };
    const command: Item = { name: 'Init', source: 'pi', description: 'Custom init' };
    const merged = mergeCommandAutocompleteItems([builtIn], [command]);

    expect(merged).toEqual([builtIn, command]);
    expect(merged.filter((item) => item.name !== 'init')).toEqual([command]);
  });

  test('keeps first-seen ordering and unrelated commands', () => {
    const builtIns: Item[] = [{ name: 'undo', source: 'pialo' }];
    const commands: Item[] = [
      { name: 'test', source: 'pi' },
      { name: 'deploy', source: 'pi' },
    ];

    const merged = mergeCommandAutocompleteItems(builtIns, commands);

    expect(merged.map((item) => item.name)).toEqual(['undo', 'test', 'deploy']);
    expect(merged[2]).toBe(commands[1]);
  });

  test('deduplicates repeated entries within each source without mutating inputs', () => {
    const first: Item = { name: 'test', source: 'pi', description: 'First' };
    const duplicate: Item = { name: 'test', source: 'pi', description: 'Second' };

    expect(mergeCommandAutocompleteItems([], [first, duplicate])).toEqual([{
      ...first,
      searchAliases: ['Second'],
    }]);
    expect(first.searchAliases).toBe(undefined);
  });

  test('handles empty inputs', () => {
    expect(mergeCommandAutocompleteItems([], [])).toEqual([]);
  });
});

describe('rankCommandAutocompleteItems', () => {
  test('places /apply name matches before fuzzy, description, and alias matches', () => {
    const commands: Item[] = [
      { name: 'apple-design', source: 'pi', description: 'Apply a design' },
      { name: 'review', source: 'pi', searchAliases: ['apply changes'] },
      { name: 'openspec-apply-change', source: 'pi' },
      { name: 'opsx-apply', source: 'pi' },
      { name: 'apply', source: 'pi' },
      { name: 'draft-notes', source: 'pi', description: 'Apply notes' },
      { name: 'zebra', source: 'pi' },
    ];

    expect(rankCommandAutocompleteItems(commands, 'apply').map((command) => command.name)).toEqual([
      'apply',
      'opsx-apply',
      'openspec-apply-change',
      'apple-design',
      'draft-notes',
      'review',
    ]);
  });

  test('keeps alphabetical order when the query is empty', () => {
    const commands: Item[] = [
      { name: 'opsx-apply', source: 'pi' },
      { name: 'apple-design', source: 'pi' },
    ];

    expect(rankCommandAutocompleteItems(commands, '').map((command) => command.name)).toEqual([
      'apple-design', 'opsx-apply',
    ]);
  });
});

describe('skill commands', () => {
  const commands: Item[] = [
    { name: 'review', source: 'pialo', description: 'Review the workspace' },
    { name: 'skill:review', source: 'skill', description: 'Review code changes' },
    { name: 'skill:systematic-debugging', source: 'skill', description: 'Debug a failure' },
    { name: 'skill:review-notes', source: 'builtin' },
    { name: 'help-skills', source: 'prompt', description: 'Explains skill:review usage' },
    { name: 'compact', source: 'builtin' },
  ];

  test('a skill short name finds the skill command beside a same-named command', () => {
    const names = rankCommandAutocompleteItems(commands, 'review').map((command) => command.name);
    expect(names).toContain('review');
    expect(names).toContain('skill:review');
  });

  test('a skill: query returns skill commands only', () => {
    expect(rankCommandAutocompleteItems(commands, 'skill:review').map((command) => command.name))
      .toEqual(['skill:review']);
    expect(rankCommandAutocompleteItems(commands, 'skill:').map((command) => command.name))
      .toEqual(['skill:review', 'skill:systematic-debugging']);
  });

  test('deduplication uses the full command name, so review and skill:review both stay', () => {
    const builtIn: Item = { name: 'review', source: 'pialo', description: 'Built-in review', isBuiltIn: true };
    const sameNamedCommand: Item = { name: 'review', source: 'pi', description: 'Plugin review' };
    const skill: Item = { name: 'skill:review', source: 'skill', description: 'Review skill' };

    const merged = mergeCommandAutocompleteItems([builtIn], [sameNamedCommand, skill]);

    expect(merged.map((command) => command.name)).toEqual(['review', 'skill:review']);
    expect(merged[0]?.description).toBe('Built-in review');
    expect(merged[0]?.searchAliases).toEqual(['Plugin review']);
  });
});
