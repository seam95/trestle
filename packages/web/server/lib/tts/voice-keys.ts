import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { normalizeCustomOpenAIBaseURL } from './base-url.js';

type VoiceKeyKind = 'openai' | 'openaiCompatible' | 'stt';

const VOICE_KEY_KINDS: VoiceKeyKind[] = ['openai', 'openaiCompatible', 'stt'];

const storedKey = z.string().trim().min(1).max(1024);
const boundKey = z.object({ key: storedKey, baseURL: z.string().max(2048) }).strict();
const storedCompatibleKey = z.union([boundKey, storedKey]).optional().catch(undefined);
const storedKeysSchema = z.object({
  openai: storedKey.optional().catch(undefined),
  openaiCompatible: storedCompatibleKey,
  stt: storedCompatibleKey,
});
const patchValue = z.union([z.literal(''), z.null(), storedKey]);
const compatiblePatch = z.union([z.literal(''), z.null(), boundKey]).optional();
export const voiceKeysPatchSchema = z.object({
  openai: patchValue.optional(),
  openaiCompatible: compatiblePatch,
  stt: compatiblePatch,
}).strict();

export type VoiceKeysPatch = z.input<typeof voiceKeysPatchSchema>;

const resolveDataDir = () => (process.env.PIALO_DATA_DIR
  ? path.resolve(process.env.PIALO_DATA_DIR)
  : path.join(os.homedir(), '.config', 'pialo'));

const voiceKeysPath = () => path.join(resolveDataDir(), 'voice-keys.json');

const errorDetails = z.object({ code: z.unknown().optional(), message: z.unknown().optional() });

const readStoredKeys = (): z.infer<typeof storedKeysSchema> => {
  let raw;
  try {
    raw = fs.readFileSync(voiceKeysPath(), 'utf8');
  } catch (error) {
    const details = errorDetails.safeParse(error).data;
    if (details?.code !== 'ENOENT') {
      console.warn('[voice] voice-keys.json is unreadable:', details?.message ?? error);
    }
    return {};
  }
  try {
    return storedKeysSchema.parse(JSON.parse(raw));
  } catch (error) {
    console.warn('[voice] voice-keys.json is malformed:', errorDetails.safeParse(error).data?.message ?? error);
    return {};
  }
};

export const readVoiceKey = (kind: VoiceKeyKind, baseURL?: string) => {
  const keys = readStoredKeys();
  if (kind === 'openai') return keys.openai;
  const record = boundKey.safeParse(keys[kind]);
  const target = normalizeCustomOpenAIBaseURL(baseURL).value;
  return record.success && target === record.data.baseURL ? record.data.key : undefined;
};

export const describeVoiceKeys = () => {
  const keys = readStoredKeys();
  return {
    openai: Boolean(keys.openai),
    openaiCompatible: boundKey.safeParse(keys.openaiCompatible).success,
    stt: boundKey.safeParse(keys.stt).success,
  };
};

export const updateVoiceKeys = (body: VoiceKeysPatch) => {
  const patch = voiceKeysPatchSchema.parse(body);
  const next = { ...readStoredKeys() };
  for (const kind of VOICE_KEY_KINDS) {
    if (!(kind in patch)) continue;
    const value = patch[kind];
    if (!value) { delete next[kind]; continue; }
    if (kind === 'openai') { next.openai = patch.openai ?? undefined; continue; }
    const record = boundKey.parse(value);
    const target = normalizeCustomOpenAIBaseURL(record.baseURL);
    if (!target.value) throw new Error(target.error ?? 'A custom server URL is required to save this voice key');
    next[kind] = { key: record.key, baseURL: target.value };
  }
  const filePath = voiceKeysPath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporaryPath, JSON.stringify(next, null, 2), { flag: 'wx', encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporaryPath, filePath);
  } finally {
    fs.rmSync(temporaryPath, { force: true });
  }
  return describeVoiceKeys();
};
