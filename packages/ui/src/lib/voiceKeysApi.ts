import { z } from 'zod';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { getRuntimeKey } from '@/lib/runtime-switch';

const voiceApiKeyStateSchema = z.object({
  openai: z.boolean(),
  openaiCompatible: z.boolean(),
  stt: z.boolean(),
});

export type VoiceApiKeyState = z.infer<typeof voiceApiKeyStateSchema>;
export type VoiceApiKeyKind = keyof VoiceApiKeyState;
type VoiceKeyPatch = { openai?: string | null; openaiCompatible?: { key: string; baseURL: string } | null; stt?: { key: string; baseURL: string } | null };

export const EMPTY_VOICE_API_KEYS = { openai: false, openaiCompatible: false, stt: false } satisfies VoiceApiKeyState;

const LEGACY_STORAGE_KEYS = {
  openai: 'openaiApiKey',
  openaiCompatible: 'openaiCompatibleApiKey',
  stt: 'sttApiKey',
} as const satisfies Record<VoiceApiKeyKind, string>;

const VOICE_API_KEY_KINDS = ['openai', 'openaiCompatible', 'stt'] as const satisfies readonly VoiceApiKeyKind[];

export const fetchVoiceApiKeys = async (): Promise<VoiceApiKeyState> => {
  const response = await runtimeFetch('/api/voice/keys', { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Failed to read voice keys: ${response.status}`);
  return voiceApiKeyStateSchema.parse(await response.json());
};

export const updateVoiceApiKeys = async (
  patch: VoiceKeyPatch,
): Promise<VoiceApiKeyState> => {
  const response = await runtimeFetch('/api/voice/keys', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error(`Failed to save voice keys: ${response.status}`);
  return voiceApiKeyStateSchema.parse(await response.json());
};

export const migrateLegacyVoiceApiKeys = async (): Promise<VoiceApiKeyState | null> => {
  if (getRuntimeKey() !== 'local' && window.__PIALO_LOCAL_ORIGIN__) return null;
  const patch: VoiceKeyPatch = {};
  const migrated: VoiceApiKeyKind[] = [];
  for (const kind of VOICE_API_KEY_KINDS) {
    const stored = window.localStorage.getItem(LEGACY_STORAGE_KEYS[kind]);
    if (stored === null) continue;
    if (stored.trim()) {
      if (kind === 'openai') patch.openai = stored.trim();
      else {
        const baseURL = window.localStorage.getItem(kind === 'stt' ? 'pialo.sttServerUrl' : 'pialo.openaiCompatibleUrl');
        if (!baseURL?.trim()) continue;
        patch[kind] = { key: stored.trim(), baseURL };
      }
    }
    migrated.push(kind);
  }
  const state = Object.keys(patch).length > 0 ? await updateVoiceApiKeys(patch) : null;
  for (const kind of migrated) {
    window.localStorage.removeItem(LEGACY_STORAGE_KEYS[kind]);
  }
  return state;
};
