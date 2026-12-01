import { fuzzyMatch } from '@/lib/utils';
import { rankByQuery } from '@/lib/search/fuzzySearch';

export interface CommandAutocompleteSearchItem {
  name: string;
  source?: string;
  description?: string;
  searchAliases?: string[];
  isBuiltIn?: boolean;
}

const SKILL_COMMAND_PREFIX = 'skill:';

const skillShortName = (command: CommandAutocompleteSearchItem): string | undefined => (
  command.source === 'skill' && command.name.startsWith(SKILL_COMMAND_PREFIX)
    ? command.name.slice(SKILL_COMMAND_PREFIX.length)
    : undefined
);

const skillQuery = (query: string): string | null => (
  query.trimStart().toLowerCase().startsWith(SKILL_COMMAND_PREFIX) ? query.trimStart().slice(SKILL_COMMAND_PREFIX.length) : null
);

function addSearchAliases<T extends CommandAutocompleteSearchItem>(winner: T, duplicate: T): T {
  const existingAliases = winner.searchAliases ?? [];
  const aliases = [
    ...existingAliases,
    ...(winner.name === duplicate.name ? [] : [duplicate.name]),
    ...(duplicate.description ? [duplicate.description] : []),
    ...(duplicate.searchAliases ?? []),
  ].filter((alias, index, values) => alias !== winner.description && values.indexOf(alias) === index);
  const unchanged = aliases.length === existingAliases.length
    && aliases.every((alias, index) => alias === existingAliases[index]);

  return unchanged ? winner : { ...winner, searchAliases: aliases };
}

export function mergeCommandAutocompleteItems<T extends CommandAutocompleteSearchItem>(
  builtIns: T[],
  commands: T[],
): T[] {
  const merged: T[] = [];
  const byName = new Map<string, { index: number; item: T; precedence: number }>();

  const addItems = (items: T[], getPrecedence: (item: T) => number) => {
    for (const item of items) {
      const precedence = getPrecedence(item);
      const identity = item.name;
      const existing = byName.get(identity);
      if (!existing) {
        byName.set(identity, { index: merged.length, item, precedence });
        merged.push(item);
        continue;
      }

      const winner = precedence > existing.precedence
        ? addSearchAliases(item, existing.item)
        : addSearchAliases(existing.item, item);
      merged[existing.index] = winner;
      byName.set(identity, {
        index: existing.index,
        item: winner,
        precedence: Math.max(existing.precedence, precedence),
      });
    }
  };

  addItems(builtIns, () => 1);
  addItems(commands, (item) => item.isBuiltIn ? 1 : 0);
  return merged;
}

export function commandMatchesSearch(command: CommandAutocompleteSearchItem, query: string): boolean {
  const shortName = skillShortName(command);
  return fuzzyMatch(command.name, query)
    || Boolean(shortName && fuzzyMatch(shortName, query))
    || Boolean(command.description && fuzzyMatch(command.description, query))
    || Boolean(command.searchAliases?.some((alias) => fuzzyMatch(alias, query)));
}

export function rankCommandAutocompleteItems<T extends CommandAutocompleteSearchItem>(
  commands: T[],
  query: string,
): T[] {
  const skillsOnlyQuery = skillQuery(query);
  const candidates = skillsOnlyQuery === null
    ? commands
    : commands.filter((command) => command.source === 'skill');
  const normalizedQuery = skillsOnlyQuery ?? query;
  const filtered = normalizedQuery
    ? candidates.filter((command) => commandMatchesSearch(command, query))
    : [...candidates];

  filtered.sort((a, b) => a.name.localeCompare(b.name));
  if (!normalizedQuery) return filtered;

  const rankedByName = rankByQuery(filtered, normalizedQuery, (command) => {
    const shortName = skillShortName(command);
    return shortName ? [shortName, command.name] : [command.name];
  });
  const matchedNames = new Set(rankedByName);
  return [...rankedByName, ...filtered.filter((command) => !matchedNames.has(command))];
}
