import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';

import type { SessionLineage, WireJson } from '@pialo/contracts';

import { isRecord, isString } from '../shared/object-guards.js';
import { parseSessionLineageRecordLine, SESSION_LINEAGE_ENTRY_TYPE } from './session-lineage.js';

export interface ScannedSession {
  path: string;
  id: string;
  cwd: string;
  name: string | undefined;
  firstPrompt: string | undefined;
  lineage: SessionLineage | undefined;
  mtimeMs: number;
}

interface ScanCacheEntry {
  mtimeMs: number;
  size: number;
  value: ScannedSession | null;
}

const SESSION_SCAN_CACHE_LIMIT = 5000;
const SESSION_TAIL_BYTES = 128 * 1024;
const scanCache = new Map<string, ScanCacheEntry>();

function sessionsRoot(): string {
  return path.join(getAgentDir(), 'sessions');
}

function messageText(message: AgentMessage): string {
  if (message.role === 'user' || message.role === 'assistant' || message.role === 'toolResult' || message.role === 'custom') {
    const content = message.content;
    if (isString(content)) return content;
    if (!Array.isArray(content)) return '';
    return content
      .flatMap((block) => (isRecord(block) && block.type === 'text' && isString(block.text) ? [block.text] : []))
      .join('\n');
  }
  return '';
}

function latestSessionName(filePath: string, size: number): string | undefined {
  const length = Math.min(size, SESSION_TAIL_BYTES);
  if (length <= 0) return undefined;
  const buffer = Buffer.alloc(length);
  let fd: number | undefined;
  try {
    fd = fs.openSync(filePath, 'r');
    fs.readSync(fd, buffer, 0, length, size - length);
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  const lines = buffer.toString('utf8').split('\n');
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]?.trim();
    if (!line) continue;
    let entry: WireJson;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(entry) || entry.type !== 'session_info') continue;
    const name = isString(entry.name) ? entry.name.trim() : '';
    return name.length > 0 ? name : undefined;
  }
  return undefined;
}

async function scanSessionFile(filePath: string): Promise<ScannedSession | null> {
  let stats: fs.Stats;
  try {
    stats = await fs.promises.stat(filePath);
  } catch {
    return null;
  }
  const cached = scanCache.get(filePath);
  if (cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) {
    return cached.value;
  }
  const input = fs.createReadStream(filePath, { encoding: 'utf8' });
  const lines = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY });
  let id: string | undefined;
  let cwd = '';
  let firstPrompt: string | undefined;
  let name: string | undefined;
  let lineage: SessionLineage | undefined;
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      let entry: WireJson;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isRecord(entry)) continue;
      if (id === undefined) {
        if (entry.type !== 'session' || !isString(entry.id)) return null;
        id = entry.id;
        cwd = isString(entry.cwd) ? entry.cwd : '';
        continue;
      }
      if (entry.type === 'session_info') {
        const candidate = isString(entry.name) ? entry.name.trim() : '';
        name = candidate.length > 0 ? candidate : undefined;
        continue;
      }
      if (entry.type === 'custom' && entry.customType === SESSION_LINEAGE_ENTRY_TYPE) {
        const record = parseSessionLineageRecordLine(line);
        if (record?.kind === 'detached') lineage = undefined;
        else if (record?.kind === 'subsession') lineage = record.lineage;
        continue;
      }
      if (entry.type !== 'message' || !isRecord(entry.message)) continue;
      if (entry.message.role !== 'user') continue;
      const parsedMessage = z.custom<AgentMessage>().safeParse(entry.message);
      const text = parsedMessage.success ? messageText(parsedMessage.data) : '';
      if (text.trim().length > 0) {
        firstPrompt ??= text;
      }
    }
  } catch {
    return null;
  } finally {
    lines.close();
    input.destroy();
  }
  if (id === undefined) return null;
  const tailName = latestSessionName(filePath, stats.size);
  const value: ScannedSession = {
    path: filePath,
    id,
    cwd,
    name: tailName ?? name,
    firstPrompt,
    lineage,
    mtimeMs: stats.mtimeMs,
  };
  if (scanCache.size >= SESSION_SCAN_CACHE_LIMIT) {
    const oldest = scanCache.keys().next().value;
    if (oldest !== undefined) scanCache.delete(oldest);
  }
  scanCache.set(filePath, { mtimeMs: stats.mtimeMs, size: stats.size, value });
  return value;
}

export async function discoverSessions(): Promise<ScannedSession[]> {
  const root = sessionsRoot();
  let directories: fs.Dirent[];
  try {
    directories = await fs.promises.readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of directories) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const directory = path.join(root, entry.name);
    try {
      const children = await fs.promises.readdir(directory);
      for (const child of children) {
        if (child.endsWith('.jsonl')) files.push(path.join(directory, child));
      }
    } catch {
      continue;
    }
  }
  const scanned = await Promise.all(files.map((file) => scanSessionFile(file)));
  return scanned.filter((entry): entry is ScannedSession => entry !== null);
}

let discoveryCache: { at: number; value: Promise<ScannedSession[]> } | null = null;

export function invalidateSessionDiscoveryCache(): void {
  discoveryCache = null;
}

export function discoverSessionsThrottled(): Promise<ScannedSession[]> {
  const now = Date.now();
  if (discoveryCache && now - discoveryCache.at < 2000) return discoveryCache.value;
  const value = discoverSessions();
  discoveryCache = { at: now, value };
  return value;
}
