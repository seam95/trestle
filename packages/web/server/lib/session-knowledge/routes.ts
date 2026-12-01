import path from 'node:path';

import express from 'express';
import { z } from 'zod';

import { isBoolean, isRecord } from '../shared/guards.js';
import type { Application } from '../shared/http-contracts.js';
import { KnowledgePinLimitError, UnknownKnowledgeSessionError, type createSessionKnowledgeRuntime } from './runtime.js';
import { hasMessage, isNonEmptyString } from './guards.js';
import { isValidSessionId } from './session-pins-store.js';

const parseJsonBody = express.json({ limit: '1mb' });

const responseStyleInstructionSchema = z.string().max(4000).nullable().optional();
const pinsSchema = z.object({
  notes: z.array(z.string().min(1).max(256)).max(200).optional(),
  plans: z.array(z.string().min(1).max(256)).max(200).optional(),
}).strict().optional();

const directorySchema = z.string().trim().min(1).max(4096)
  .refine((value) => !value.includes('\0') && path.isAbsolute(value));

export interface SessionKnowledgeRouteDependencies {
  sessionKnowledgeRuntime: Pick<
    ReturnType<typeof createSessionKnowledgeRuntime>,
    'sync' | 'collectSummaryForSession' | 'collectSummary' | 'setPin' | 'resolveProject'
  >;
}

export const registerSessionKnowledgeRoutes = (app: Application, dependencies: SessionKnowledgeRouteDependencies) => {
  const { sessionKnowledgeRuntime } = dependencies;

  app.post('/api/session-knowledge/sync', parseJsonBody, async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const sessionId = isNonEmptyString(body.sessionId) ? body.sessionId.trim() : '';
    const parsedDirectory = directorySchema.safeParse(body.directory);
    if (!isValidSessionId(sessionId) || !parsedDirectory.success) {
      return res.status(400).json({ error: 'valid sessionId and directory are required' });
    }
    const directory = parsedDirectory.data;
    const parsedResponseStyleInstruction = responseStyleInstructionSchema.safeParse(body.responseStyleInstruction);
    if (!parsedResponseStyleInstruction.success) {
      return res.status(400).json({ error: 'responseStyleInstruction is invalid' });
    }
    const parsedPins = pinsSchema.safeParse(body.pins);
    if (!parsedPins.success) {
      return res.status(400).json({ error: 'pins are invalid' });
    }
    const pins = parsedPins.data === undefined
      ? undefined
      : { notes: parsedPins.data.notes ?? [], plans: parsedPins.data.plans ?? [] };
    try {
      const synced = await sessionKnowledgeRuntime.sync(
        sessionId,
        directory,
        parsedResponseStyleInstruction.data,
        pins,
      );
      if (!synced) return res.status(400).json({ error: 'Unknown session directory' });
      return res.json({ synced: true });
    } catch (error) {
      if (error instanceof UnknownKnowledgeSessionError) return res.status(400).json({ error: error.message });
      return res.status(500).json({ error: (hasMessage(error) ? error.message : undefined) ?? 'Unable to sync session knowledge' });
    }
  });

  app.get('/api/session-knowledge/summary', async (req, res) => {
    const parsedDirectory = directorySchema.safeParse(req.query.directory);
    if (!parsedDirectory.success) {
      return res.status(400).json({ error: 'directory is required' });
    }
    const directory = parsedDirectory.data;
    const sessionId = isNonEmptyString(req.query.sessionId) ? req.query.sessionId.trim() : '';
    if (sessionId && !isValidSessionId(sessionId)) {
      return res.status(400).json({ error: 'sessionId is invalid' });
    }
    try {
      return res.json(sessionId
        ? await sessionKnowledgeRuntime.collectSummaryForSession(sessionId, directory)
        : await sessionKnowledgeRuntime.collectSummary(directory));
    } catch (error) {
      if (error instanceof UnknownKnowledgeSessionError) return res.status(404).json({ error: error.message });
      return res.status(500).json({ error: (hasMessage(error) ? error.message : undefined) ?? 'Unable to read session knowledge' });
    }
  });

  app.post('/api/session-knowledge/pin', parseJsonBody, async (req, res) => {
    const body = req.body;
    if (!isRecord(body)) return res.status(400).json({ error: 'Body must be an object' });
    const sessionId = isNonEmptyString(body.sessionId) ? body.sessionId.trim() : '';
    const parsedDirectory = directorySchema.safeParse(body.directory);
    const id = isNonEmptyString(body.id) ? body.id.trim() : '';
    const kind = body.kind === 'note' || body.kind === 'plan' ? body.kind : '';
    if (!isValidSessionId(sessionId) || !parsedDirectory.success || !id || id.length > 256 || !kind || !isBoolean(body.pinned)) {
      return res.status(400).json({ error: 'sessionId, directory, kind, id and pinned are required' });
    }
    const directory = parsedDirectory.data;
    try {
      if (!await sessionKnowledgeRuntime.resolveProject(directory)) {
        return res.status(400).json({ error: 'Unknown session directory' });
      }
      return res.json({ pins: await sessionKnowledgeRuntime.setPin(sessionId, directory, kind, id, body.pinned) });
    } catch (error) {
      if (error instanceof UnknownKnowledgeSessionError || error instanceof KnowledgePinLimitError) return res.status(400).json({ error: error.message });
      return res.status(500).json({ error: (hasMessage(error) ? error.message : undefined) ?? 'Unable to update pin' });
    }
  });
};
