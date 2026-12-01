import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { McpScanRisk, McpScanSource, McpScanTool } from '@pialo/contracts';

import { isBoolean, isNumber, isRecord, isString } from '../shared/object-guards.js';
import type { McpRawConfig } from './mcp-config.js';

export type { McpScanRisk, McpScanSource, McpScanTool };

export interface McpScanCandidateInternal {
  name: string;
  tool: McpScanTool;
  source: string;
  path: string;
  transport: 'stdio' | 'http';
  target: string;
  risk: McpScanRisk[];
  version: string;
  disabled: boolean;
  filePath: string;
  config: McpRawConfig;
}

export interface ExternalMcpScanResult {
  sources: McpScanSource[];
  candidates: McpScanCandidateInternal[];
}

export interface ScanExternalMcpOptions {
  home?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}

const MAX_CANDIDATES_PER_SOURCE = 128;

type TomlValue = string | number | boolean | TomlValue[] | TomlTable;

interface TomlTable {
  [key: string]: TomlValue;
}

function isTomlValue(value: unknown): value is TomlValue {
  if (isString(value) || isNumber(value) || isBoolean(value)) return true;
  if (Array.isArray(value)) return value.every(isTomlValue);
  if (isRecord(value)) return Object.values(value).every(isTomlValue);
  return false;
}

function isTomlTable(value: unknown): value is TomlTable {
  return isRecord(value) && Object.values(value).every(isTomlValue);
}
const CREDENTIAL_KEY = /(authorization|api[_-]?key|token|secret|password|credential)/i;

function redactPath(filePath: string, home: string): string {
  if (filePath === home) return '~';
  if (filePath.startsWith(`${home}${path.sep}`)) return `~${filePath.slice(home.length)}`;
  return filePath;
}

function stripComment(line: string): string {
  let quote = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"' && line[index - 1] !== '\\') quote = !quote;
    if (char === '#' && !quote) return line.slice(0, index);
  }
  return line;
}

function splitTopLevel(raw: string, delimiter: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = false;
  let current = '';
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (char === '"' && raw[index - 1] !== '\\') quote = !quote;
    if (!quote) {
      if (char === '[' || char === '{') depth += 1;
      if (char === ']' || char === '}') depth -= 1;
      if (char === delimiter && depth === 0) {
        parts.push(current.trim());
        current = '';
        continue;
      }
    }
    current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return isString(parsed) ? parsed : trimmed.slice(1, -1);
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function parseTomlValue(raw: string): TomlValue {
  const value = raw.trim();
  if (value.startsWith('"')) return unquote(value);
  if (value.startsWith('[')) {
    return splitTopLevel(value.slice(1, -1), ',').map(parseTomlValue);
  }
  if (value.startsWith('{')) {
    const result: TomlTable = {};
    for (const entry of splitTopLevel(value.slice(1, -1), ',')) {
      const separator = entry.indexOf('=');
      if (separator < 0) continue;
      result[unquote(entry.slice(0, separator))] = parseTomlValue(entry.slice(separator + 1));
    }
    return result;
  }
  if (value === 'true') return true;
  if (value === 'false') return false;
  const number = Number(value);
  return isNumber(number) ? number : value;
}

function tablePath(raw: string): string[] {
  return splitTopLevel(raw, '.').map(unquote);
}

function parseToml(text: string): TomlTable {
  const root: TomlTable = {};
  let current = root;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = stripComment(line).trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      current = root;
      for (const key of tablePath(trimmed.slice(1, -1))) {
        const next = current[key];
        if (isTomlTable(next)) current = next;
        else {
          const created: TomlTable = {};
          current[key] = created;
          current = created;
        }
      }
      continue;
    }
    const separator = trimmed.indexOf('=');
    if (separator < 0) continue;
    current[unquote(trimmed.slice(0, separator))] = parseTomlValue(trimmed.slice(separator + 1));
  }
  return root;
}

function normalizeEntry(name: string, raw: TomlValue): McpRawConfig | null {
  if (!isRecord(raw)) return null;
  const config: McpRawConfig = { ...raw };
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
  return config;
}

function targetOf(config: McpRawConfig): string {
  if (isString(config.url)) {
    try {
      const parsed = new URL(config.url);
      return `${parsed.origin}${parsed.pathname}`;
    } catch {
      return config.url;
    }
  }
  const command = isString(config.command) ? config.command : '';
  const args = Array.isArray(config.args) ? config.args.filter(isString).slice(0, 4) : [];
  return [command, ...args].filter(Boolean).join(' ');
}

function risksOf(config: McpRawConfig): McpScanRisk[] {
  const risks: McpScanRisk[] = [];
  const values = (key: 'env' | 'headers'): Array<[string, string]> => {
    const record = config[key];
    if (!isRecord(record)) return [];
    const entries: Array<[string, string]> = [];
    for (const [entryKey, value] of Object.entries(record)) {
      if (isString(value)) entries.push([entryKey, value]);
    }
    return entries;
  };
  const entries = [...values('env'), ...values('headers')];
  if (entries.some(([key, value]) => CREDENTIAL_KEY.test(key) || /bearer\s+/i.test(value))) {
    risks.push('credentials');
  }
  if (entries.some(([, value]) => value.startsWith('!'))) risks.push('value-commands');
  if (isString(config.url) && /^http:\/\//i.test(config.url)) {
    try {
      const host = new URL(config.url).hostname;
      if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) risks.push('plain-http');
    } catch {
      risks.push('plain-http');
    }
  }
  return risks;
}

function candidatesFromConfig(
  value: TomlTable | null,
  tool: McpScanTool,
  source: string,
  filePath: string,
  version: string,
  home: string,
): McpScanCandidateInternal[] {
  if (value === null) return [];
  const candidates: McpScanCandidateInternal[] = [];
  for (const [name, raw] of Object.entries(value).slice(0, MAX_CANDIDATES_PER_SOURCE)) {
    const config = normalizeEntry(name, raw);
    if (!config) continue;
    if (!isString(config.command) && !isString(config.url)) continue;
    candidates.push({
      name,
      tool,
      source,
      path: redactPath(filePath, home),
      transport: isString(config.url) ? 'http' : 'stdio',
      target: targetOf(config),
      risk: risksOf(config),
      version,
      disabled: config.enabled === false,
      filePath,
      config,
    });
  }
  return candidates;
}

interface SourceDefinition {
  tool: McpScanTool;
  label: string;
  file: string;
  format: 'json' | 'toml';
}

function sourceDefinitions(home: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): SourceDefinition[] {
  const xdgConfig = env.XDG_CONFIG_HOME ?? path.join(home, '.config');
  const codexHome = env.CODEX_HOME ?? path.join(home, '.codex');
  const desktop = platform === 'darwin'
    ? path.join(home, 'Library/Application Support/Claude/claude_desktop_config.json')
    : platform === 'win32'
      ? path.join(env.APPDATA ?? path.join(home, 'AppData/Roaming'), 'Claude/claude_desktop_config.json')
      : path.join(xdgConfig, 'Claude/claude_desktop_config.json');
  return [
    { tool: 'claude-code', label: 'Claude Code', file: path.join(home, '.claude.json'), format: 'json' },
    { tool: 'claude-desktop', label: 'Claude Desktop', file: desktop, format: 'json' },
    { tool: 'cursor', label: 'Cursor', file: path.join(home, '.cursor/mcp.json'), format: 'json' },
    { tool: 'codex', label: 'Codex', file: path.join(codexHome, 'config.toml'), format: 'toml' },
    { tool: 'opencode', label: 'OpenCode', file: path.join(xdgConfig, 'opencode/opencode.json'), format: 'json' },
  ];
}

function versionOf(filePath: string): string {
  const stat = fs.statSync(filePath);
  return `${stat.mtimeMs}:${stat.size}`;
}

function serversOf(value: TomlValue, format: 'json' | 'toml'): TomlTable | null {
  if (!isRecord(value)) return null;
  if (format === 'toml') return isTomlTable(value.mcp_servers) ? value.mcp_servers : null;
  for (const key of ['mcpServers', 'servers', 'mcp']) {
    if (isTomlTable(value[key])) return value[key];
  }
  return null;
}

export function scanExternalMcpSources(options: ScanExternalMcpOptions = {}): ExternalMcpScanResult {
  const home = options.home ?? os.homedir();
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const sources: McpScanSource[] = [];
  const candidates: McpScanCandidateInternal[] = [];

  for (const source of sourceDefinitions(home, env, platform)) {
    if (!fs.existsSync(source.file)) continue;
    const summary: McpScanSource = {
      tool: source.tool,
      label: source.label,
      path: redactPath(source.file, home),
      count: 0,
    };
    try {
      const parsed = source.format === 'toml'
        ? parseToml(fs.readFileSync(source.file, 'utf8'))
        : JSON.parse(fs.readFileSync(source.file, 'utf8').replace(/^\uFEFF/, ''));
      const version = versionOf(source.file);
      const entries = candidatesFromConfig(
        serversOf(parsed, source.format),
        source.tool,
        source.label,
        source.file,
        version,
        home,
      );
      summary.count = entries.length;
      candidates.push(...entries);
    } catch {
      summary.error = `Cannot parse ${redactPath(source.file, home)}`;
    }
    sources.push(summary);
  }
  return { sources, candidates };
}
