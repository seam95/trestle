import { loadOpenAI } from './openai-sdk.js';
import { normalizeCustomOpenAIBaseURL } from './base-url.js';
import { createEndpointPathFetch, createVoiceUpstreamFetch, normalizeEndpointPath } from './endpoint-path.js';
import { isRecord } from '../shared/object-guards.js';
import type OpenAI from 'openai';
import type { ClientOptions } from 'openai';
import type { SpeechCreateParams } from 'openai/resources/audio/speech';

export interface SpeechOptions {
  text: string;
  voice?: SpeechCreateParams['voice'];
  model?: SpeechCreateParams['model'];
  speed?: number;
  instructions?: string | undefined;
  apiKey?: string | undefined;
  baseURL?: string | undefined;
  endpointPath?: string | undefined;
}

export interface TtsServiceOptions {
  resolveApiKey: () => Promise<string | null>;
}

const DEFAULT_SPEECH_PATH = '/audio/speech';
const OPENAI_BASE_URL = 'https://api.openai.com/v1';

export const TTS_VOICES = [
  'alloy', 'ash', 'ballad', 'coral', 'echo', 'fable',
  'nova', 'onyx', 'sage', 'shimmer', 'verse', 'marin', 'cedar'
];

export class TTSService {
  _client: OpenAI | null;
  _lastApiKey: string | null;
  _resolveApiKey: () => Promise<string | null>;

  constructor({ resolveApiKey }: TtsServiceOptions) {
    this._client = null;
    this._lastApiKey = null;
    this._resolveApiKey = resolveApiKey;
  }

  async _getClient() {
    let apiKey = await this._resolveApiKey();
    if (apiKey && (!this._client || this._lastApiKey !== apiKey)) {
      const OpenAI = await loadOpenAI();
      apiKey = await this._resolveApiKey();
      if (apiKey) {
        this._client = new OpenAI({ apiKey, baseURL: OPENAI_BASE_URL, fetch: createVoiceUpstreamFetch(apiKey) });
        this._lastApiKey = apiKey;
      }
    }

    if (!apiKey) {
      this._client = null;
      this._lastApiKey = null;
      return null;
    }

    return this._client;
  }

  async isAvailable() {
    const apiKey = await this._resolveApiKey();
    if (!apiKey) {
      this._client = null;
      this._lastApiKey = null;
    }
    return Boolean(apiKey);
  }

  async generateSpeechStream(options: SpeechOptions) {
    const {
      text,
      voice = 'coral',
      model = 'gpt-4o-mini-tts',
      speed = 1.0,
      instructions,
      apiKey,
      baseURL,
      endpointPath,
    } = options;

    const normalizedBaseURLResult = normalizeCustomOpenAIBaseURL(baseURL);
    if (normalizedBaseURLResult.error) {
      throw new Error(normalizedBaseURLResult.error);
    }
    const normalizedBaseURL = normalizedBaseURLResult.value;

    const endpointPathResult = normalizeEndpointPath(endpointPath);
    if (endpointPathResult.error) {
      throw new Error(endpointPathResult.error);
    }
    const normalizedEndpointPath = endpointPathResult.value;
    if (normalizedEndpointPath && !normalizedBaseURL) {
      throw new Error('A custom endpoint path needs a custom server URL');
    }

    let client;
    if (normalizedBaseURL || apiKey) {
      const upstreamFetch = createVoiceUpstreamFetch(apiKey);
      const clientOpts: ClientOptions = { baseURL: normalizedBaseURL ?? OPENAI_BASE_URL, apiKey: apiKey || 'not-required', fetch: upstreamFetch };
      if (normalizedEndpointPath) {
        clientOpts.fetch = createEndpointPathFetch({
          endpointPath: normalizedEndpointPath,
          defaultPath: DEFAULT_SPEECH_PATH,
          baseFetch: upstreamFetch,
        });
      }
      const OpenAI = await loadOpenAI();
      client = new OpenAI(clientOpts);
    } else {
      client = await this._getClient();
    }

    if (!client) {
      throw new Error('TTS service not available. Provide an API key, set OPENAI_API_KEY, or set a custom server URL in settings.');
    }

    if (!text.trim()) {
      throw new Error('Text is required for TTS');
    }

    try {
      const speechParams: SpeechCreateParams = normalizedBaseURL
        ? { model, voice, input: text, speed, response_format: 'mp3' }
        : {
            model,
            voice,
            input: text,
            speed,
            ...(instructions && { instructions }),
            response_format: 'mp3',
          };

      console.log('[TTSService] Generating speech — model:', model, 'voice:', voice, 'baseURL:', normalizedBaseURL ?? '(openai)');
      const response = await client.audio.speech.create(speechParams);

      const arrayBuffer = await response.arrayBuffer();
      const contentType = response.headers.get('content-type') ?? 'audio/mpeg';
      return {
        buffer: Buffer.from(arrayBuffer),
        contentType,
      };
    } catch (error) {
      console.error('[TTSService] Error generating speech:', error);
      throw new Error(`Failed to generate speech: ${(isRecord(error) ? error.message : undefined) || 'Unknown error'}`);
    }
  }

  async generateSpeechBuffer(options: SpeechOptions) {
    const client = await this._getClient();
    if (!client) {
      throw new Error('OpenAI API key not configured. Set OPENAI_API_KEY or add an OpenAI API key in provider settings.');
    }

    const {
      text,
      voice = 'coral',
      model = 'gpt-4o-mini-tts',
      speed = 1.0,
      instructions
    } = options;

    try {
      const response = await client.audio.speech.create({
        model,
        voice,
        input: text,
        speed,
        ...(instructions && { instructions }),
        response_format: 'mp3',
      });

      const arrayBuffer = await response.arrayBuffer();
      return Buffer.from(arrayBuffer);
    } catch (error) {
      console.error('[TTSService] Error generating speech buffer:', error);
      throw error;
    }
  }
}

export const createTtsService = (options: TtsServiceOptions) => new TTSService(options);
