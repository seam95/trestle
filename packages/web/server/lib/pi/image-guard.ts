import type {
  ContextEvent,
  ContextEventResult,
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import {
  ACCEPTED_IMAGE_TYPES,
  IMAGE_MAX_BASE64_BYTES,
  type Model,
} from '@pialo/contracts';

import { isRecord, isString } from '../shared/object-guards.js';
import { imageDimensions } from './image-store.js';

export const SINGLE_IMAGE_EDGE_LIMIT = 8000;
export const MANY_IMAGE_EDGE_LIMIT = 2000;
export const MANY_IMAGE_THRESHOLD = 20;
export const CONTEXT_IMAGE_BASE64_BUDGET = 24 * 1024 * 1024;

const ACCEPTED: ReadonlySet<string> = new Set(ACCEPTED_IMAGE_TYPES);
const REMOVAL_HINT = 'ask the user to re-attach a smaller version if it is still needed';

interface ImageContentBlock {
  data: string;
  mimeType: string;
}

function isImageContentBlock(value: unknown): value is ImageContentBlock {
  return isRecord(value) && value.type === 'image' && isString(value.data) && isString(value.mimeType);
}

function contentBlocks<Message>(message: Message): unknown[] | undefined {
  if (!isRecord(message)) return undefined;
  return Array.isArray(message.content) ? message.content : undefined;
}

const megabytes = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
const megabyteLimit = (bytes: number) => `${bytes / (1024 * 1024)}MB`;

export function guardOversizedImages<Message>(messages: readonly Message[]): Message[] | undefined {
  const imageBlocks: ImageContentBlock[] = [];
  const sniffed = new Map<ImageContentBlock, { width: number; height: number } | undefined>();
  for (const message of messages) {
    for (const block of contentBlocks(message) ?? []) {
      if (!isImageContentBlock(block)) continue;
      imageBlocks.push(block);
      sniffed.set(block, imageDimensions(block.data));
    }
  }
  if (imageBlocks.length === 0) return undefined;

  const notes = new Map<ImageContentBlock, string>();
  for (const block of imageBlocks) {
    if (!ACCEPTED.has(block.mimeType.toLowerCase())) {
      notes.set(
        block,
        `[image removed: media type ${block.mimeType} is not supported by the provider (accepted: ${ACCEPTED_IMAGE_TYPES.join(', ')}) — ${REMOVAL_HINT}]`,
      );
      continue;
    }
    if (block.data.length > IMAGE_MAX_BASE64_BYTES) {
      notes.set(
        block,
        `[image removed: ${megabytes(block.data.length)} of base64 exceeds the provider's ${megabyteLimit(IMAGE_MAX_BASE64_BYTES)} image payload limit — ${REMOVAL_HINT}]`,
      );
      continue;
    }
    const dimensions = sniffed.get(block);
    if (dimensions && (dimensions.width > SINGLE_IMAGE_EDGE_LIMIT || dimensions.height > SINGLE_IMAGE_EDGE_LIMIT)) {
      notes.set(
        block,
        `[image removed: ${dimensions.width}×${dimensions.height} exceeds the provider's ${SINGLE_IMAGE_EDGE_LIMIT}px image-dimension limit — ${REMOVAL_HINT}]`,
      );
    }
  }

  const survivors = imageBlocks.filter((block) => !notes.has(block));
  let totalBytes = survivors.reduce((sum, block) => sum + block.data.length, 0);
  if (totalBytes > CONTEXT_IMAGE_BASE64_BUDGET) {
    for (const block of [...survivors].sort((left, right) => right.data.length - left.data.length)) {
      if (totalBytes <= CONTEXT_IMAGE_BASE64_BUDGET) break;
      notes.set(
        block,
        `[image removed: ${megabytes(block.data.length)} of base64 pushed the request's total image payload over the ${megabyteLimit(CONTEXT_IMAGE_BASE64_BUDGET)} budget (the provider caps the whole request) — ${REMOVAL_HINT}]`,
      );
      totalBytes -= block.data.length;
    }
  }

  let surviving = imageBlocks.length - notes.size;
  if (surviving > MANY_IMAGE_THRESHOLD) {
    const longEdge = (block: ImageContentBlock) => {
      const dimensions = sniffed.get(block);
      return dimensions ? Math.max(dimensions.width, dimensions.height) : 0;
    };
    const strictViolators = imageBlocks
      .filter((block) => !notes.has(block) && longEdge(block) > MANY_IMAGE_EDGE_LIMIT)
      .sort((left, right) => longEdge(right) - longEdge(left));
    for (const block of strictViolators) {
      if (surviving <= MANY_IMAGE_THRESHOLD) break;
      const dimensions = sniffed.get(block);
      notes.set(
        block,
        `[image removed: ${dimensions?.width}×${dimensions?.height} exceeds the provider's ${MANY_IMAGE_EDGE_LIMIT}px image-dimension limit for requests carrying more than ${MANY_IMAGE_THRESHOLD} images — ${REMOVAL_HINT}]`,
      );
      surviving -= 1;
    }
  }
  if (notes.size === 0) return undefined;

  return messages.map((message) => {
    const blocks = contentBlocks(message);
    if (!blocks?.some((block) => isImageContentBlock(block) && notes.has(block))) return message;
    const content = blocks.map((block) => {
      if (!isImageContentBlock(block)) return block;
      const note = notes.get(block);
      return note ? { type: 'text', text: note } : block;
    });
    return Object.assign({}, message, { content });
  });
}

export function isAnthropicFamilyModel(
  model: Pick<Model<string>, 'api' | 'provider' | 'id'> | undefined,
): boolean {
  if (!model) return false;
  if (model.provider === 'anthropic' || model.api === 'anthropic-messages') return true;
  return /claude/i.test(model.id);
}

export function oversizedImageGuard(pi: ExtensionAPI): void {
  const handler = (event: ContextEvent, ctx: ExtensionContext): ContextEventResult => {
    if (!isAnthropicFamilyModel(ctx.model)) return {};
    const messages = guardOversizedImages(event.messages);
    return messages ? { messages } : {};
  };
  pi.on('context', handler);
}
