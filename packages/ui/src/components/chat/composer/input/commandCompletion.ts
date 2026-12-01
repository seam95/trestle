import { matchSlashCompletion } from '../../composer/language/triggers';

export interface CommandInsertion {
  start: number;
  end: number;
  inserted: string;
  nextValue: string;
  cursor: number;
}

export interface CommandRemoval {
  start: number;
  end: number;
  nextValue: string;
  cursor: number;
}

export function removeCommandAtSlashWord(
  value: string,
  cursorPosition: number,
): CommandRemoval | null {
  const match = matchSlashCompletion(value, cursorPosition);
  if (!match) return null;

  return {
    start: match.start,
    end: match.end,
    nextValue: `${value.slice(0, match.start)}${value.slice(match.end)}`,
    cursor: match.start,
  };
}

export function insertCommandAtSlashWord(
  value: string,
  cursorPosition: number,
  commandName: string,
): CommandInsertion | null {
  const match = matchSlashCompletion(value, cursorPosition);
  if (!match) return null;

  const hasTrailingWhitespace = match.end < value.length && /\s/.test(value[match.end]);
  const inserted = hasTrailingWhitespace ? `/${commandName}` : `/${commandName} `;
  return {
    start: match.start,
    end: match.end,
    inserted,
    nextValue: `${value.slice(0, match.start)}${inserted}${value.slice(match.end)}`,
    cursor: match.start + commandName.length + 2,
  };
}
