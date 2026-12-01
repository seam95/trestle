export type ParsedCommandLineArgs =
  | { ok: true; args: string[] | null }
  | { ok: false; reason: 'unclosed-quote' | 'null-byte' };

export function parseCommandLineArgs(raw: string): ParsedCommandLineArgs {
  if (raw.includes('\0')) return { ok: false, reason: 'null-byte' };

  const args: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let started = false;

  for (let index = 0; index < raw.length; index += 1) {
    const character = raw[index];
    if (quote !== null) {
      if (character === quote) {
        quote = null;
        started = true;
        continue;
      }
      if (quote === '"' && character === '\\' && index + 1 < raw.length) {
        index += 1;
        current += raw[index];
        started = true;
        continue;
      }
      current += character;
      started = true;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      started = true;
      continue;
    }
    if (/\s/.test(character)) {
      if (started) {
        args.push(current);
        current = '';
        started = false;
      }
      continue;
    }
    current += character;
    started = true;
  }

  if (quote !== null) return { ok: false, reason: 'unclosed-quote' };
  if (started) args.push(current);
  return { ok: true, args: args.length > 0 ? args : null };
}

const needsQuotes = (value: string): boolean => value === '' || /[\s"']/.test(value);

const quoteArg = (value: string): string => (
  needsQuotes(value)
    ? `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
    : value
);

export function formatCommandLineArgs(args: readonly string[] | null): string {
  if (args === null || args.length === 0) return '';
  return args.map(quoteArg).join(' ');
}
