import fs from 'node:fs';
import path from 'node:path';

import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';

import type { Application } from '../shared/http-contracts.js';
import { writeFileAtomicSync } from '../shared/atomic-write.js';

const CONTEXT_FILE_NAMES = [
  'AGENTS.override.md',
  'AGENTS.md',
  'AGENTS.MD',
  'CLAUDE.md',
  'CLAUDE.MD',
] as const;
const DEFAULT_CONTEXT_FILE_NAME = 'AGENTS.md';
const MAX_CONTENT_BYTES = 1024 * 1024;

interface AgentsMdDocument {
  content: string;
  exists: boolean;
  path: string;
}

interface AgentsMdWriteInput {
  content: string;
  expectedContent: string | null;
}

interface AgentsMdFile {
  path: string;
  content: string;
}

const writeRequest = z.object({
  content: z.string(),
  expectedContent: z.string().nullable(),
});

const stripBom = (content: string): string => (
  content.charCodeAt(0) === 0xfeff ? content.slice(1) : content
);

function findContextFile(agentDir: string): AgentsMdFile | null {
  for (const name of CONTEXT_FILE_NAMES) {
    const candidate = path.join(agentDir, name);
    try {
      if (!fs.statSync(candidate).isFile()) continue;
      return { path: candidate, content: stripBom(fs.readFileSync(candidate, 'utf8')) };
    } catch {
      continue;
    }
  }
  return null;
}

function readAgentsMd(): AgentsMdDocument {
  const agentDir = getAgentDir();
  const found = findContextFile(agentDir);
  if (found) return { content: found.content, exists: true, path: found.path };
  return { content: '', exists: false, path: path.join(agentDir, DEFAULT_CONTEXT_FILE_NAME) };
}

function writeAgentsMd(input: AgentsMdWriteInput): { kind: 'written' } | { kind: 'conflict' } {
  const agentDir = getAgentDir();
  const found = findContextFile(agentDir);
  const current = found?.content ?? null;
  if (current !== input.expectedContent) return { kind: 'conflict' };
  writeFileAtomicSync(found?.path ?? path.join(agentDir, DEFAULT_CONTEXT_FILE_NAME), input.content);
  return { kind: 'written' };
}

const invalidBodyMessage = 'content must be a string and expectedContent a string or null';

export function registerAgentsMdRoutes(app: Application): void {
  app.get('/api/behavior/agents-md', (_req, res) => {
    try {
      res.json(readAgentsMd());
    } catch (cause) {
      console.error('[API:GET /api/behavior/agents-md] Failed to read the global AGENTS.md file:', cause);
      res.status(500).json({ error: 'Failed to read the global AGENTS.md file' });
    }
  });

  app.put<unknown>('/api/behavior/agents-md', (req, res) => {
    const parsed = writeRequest.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: invalidBodyMessage });
      return;
    }
    if (Buffer.byteLength(parsed.data.content, 'utf8') > MAX_CONTENT_BYTES) {
      res.status(413).json({ error: 'Content exceeds the 1 MiB limit' });
      return;
    }
    try {
      const result = writeAgentsMd(parsed.data);
      if (result.kind === 'conflict') {
        res.status(409).json({ error: 'The global AGENTS.md changed on disk' });
        return;
      }
      res.json({ success: true });
    } catch (cause) {
      console.error('[API:PUT /api/behavior/agents-md] Failed to write the global AGENTS.md file:', cause);
      res.status(500).json({ error: 'Failed to write the global AGENTS.md file' });
    }
  });
}
