import { describe, expect, test } from 'bun:test';

import { formatCommandLineArgs, parseCommandLineArgs } from './commandLineArgs';

describe('command line arguments', () => {
  test('an empty command is unset', () => {
    expect(parseCommandLineArgs('   ')).toEqual({ ok: true, args: null });
    expect(parseCommandLineArgs('')).toEqual({ ok: true, args: null });
  });

  test('splits plain arguments', () => {
    expect(parseCommandLineArgs('pnpm --silent')).toEqual({ ok: true, args: ['pnpm', '--silent'] });
  });

  test('keeps quoted arguments with spaces and round-trips them', () => {
    const raw = '"/opt/my node/bin/pnpm" --registry "https://example.com"';
    const parsed = parseCommandLineArgs(raw);
    expect(parsed).toEqual({
      ok: true,
      args: ['/opt/my node/bin/pnpm', '--registry', 'https://example.com'],
    });
    if (!parsed.ok) throw new Error('expected a parsed command');
    const formatted = formatCommandLineArgs(parsed.args);
    expect(parseCommandLineArgs(formatted)).toEqual(parsed);
  });

  test('round-trips quotes, backslashes and empty arguments', () => {
    const args = ['a "quoted" value', 'C:\\path with space', '', "it's fine"];
    const formatted = formatCommandLineArgs(args);
    expect(parseCommandLineArgs(formatted)).toEqual({ ok: true, args });
  });

  test('an unclosed quote is rejected', () => {
    expect(parseCommandLineArgs('pnpm "unfinished')).toEqual({
      ok: false,
      reason: 'unclosed-quote',
    });
    expect(parseCommandLineArgs("pnpm 'unfinished")).toEqual({
      ok: false,
      reason: 'unclosed-quote',
    });
  });

  test('a null byte is rejected', () => {
    expect(parseCommandLineArgs('pnpm\0--silent')).toEqual({ ok: false, reason: 'null-byte' });
  });
});
