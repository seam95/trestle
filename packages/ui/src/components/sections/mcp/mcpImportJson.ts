import type { WireJson } from '@pialo/contracts';

export interface McpJsonCandidate {
  name: string;
  config: Record<string, WireJson>;
  transport: 'stdio' | 'http';
  target: string;
  risk: Array<'credentials' | 'value-commands' | 'plain-http'>;
  disabled: boolean;
}

const CREDENTIAL_KEY = /(authorization|api[_-]?key|token|secret|password|credential)/i;

const isRecord = (value: WireJson): value is Record<string, WireJson> => (
  value !== null && Object.prototype.toString.call(value) === '[object Object]'
);

const isString = (value: WireJson): value is string => Object.prototype.toString.call(value) === '[object String]';

function normalizeEntry(name: string, raw: Record<string, WireJson>): McpJsonCandidate {
  const config: Record<string, WireJson> = { ...raw };
  if (Array.isArray(raw.command)) {
    const parts = raw.command.filter(isString);
    config.command = parts[0] ?? '';
    if (parts.length > 1) config.args = parts.slice(1);
    delete config.type;
  }
  if (isRecord(raw.environment)) {
    config.env = raw.environment;
    delete config.environment;
  }
  if (raw.type === 'remote' || raw.type === 'http') delete config.type;
  if (raw.disabled === true || raw.enabled === false) {
    config.enabled = false;
    delete config.disabled;
  }
  const risk: McpJsonCandidate['risk'] = [];
  const values: Array<[string, string]> = [];
  for (const key of ['env', 'headers'] as const) {
    const record = config[key];
    if (!isRecord(record)) continue;
    for (const [entryKey, value] of Object.entries(record)) {
      if (isString(value)) values.push([entryKey, value]);
    }
  }
  if (values.some(([key, value]) => CREDENTIAL_KEY.test(key) || /bearer\s+/i.test(value))) risk.push('credentials');
  if (values.some(([, value]) => value.startsWith('!'))) risk.push('value-commands');
  if (isString(config.url) && /^http:\/\//i.test(config.url)) {
    try {
      const host = new URL(config.url).hostname;
      if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) risk.push('plain-http');
    } catch {
      risk.push('plain-http');
    }
  }
  const transport = isString(config.url) ? 'http' : 'stdio';
  const target = isString(config.url)
    ? config.url
    : [isString(config.command) ? config.command : '', ...(Array.isArray(config.args) ? config.args.filter(isString).slice(0, 4) : [])].filter(Boolean).join(' ');
  return { name, config, transport, target, risk, disabled: config.enabled === false };
}

export function parseMcpJson(text: string): McpJsonCandidate[] {
  // SAFETY: The parsed value is narrowed by isRecord and isString before any field is read.
  const parsed = JSON.parse(text) as WireJson;
  if (!isRecord(parsed)) throw new Error('The JSON must contain an object');
  let entries: Record<string, WireJson> | null = null;
  for (const key of ['mcpServers', 'servers', 'mcp']) {
    const candidate = parsed[key];
    if (isRecord(candidate)) {
      entries = candidate;
      break;
    }
  }
  if (entries === null && (isString(parsed.command) || isString(parsed.url))) {
    const name = isString(parsed.name) ? parsed.name : 'pasted-server';
    entries = { [name]: parsed };
  }
  if (entries === null) {
    const values = Object.values(parsed);
    if (values.length > 0 && values.every((value) => (
      isRecord(value) && (isString(value.command) || isString(value.url))
    ))) {
      entries = parsed;
    }
  }
  if (entries === null) throw new Error('No mcpServers object was found');
  const candidates: McpJsonCandidate[] = [];
  for (const [name, raw] of Object.entries(entries)) {
    if (!isRecord(raw)) continue;
    const candidate = normalizeEntry(name, raw);
    if (!isString(candidate.config.command) && !isString(candidate.config.url)) continue;
    candidates.push(candidate);
  }
  return candidates;
}
