import { z } from 'zod';
import type { JsonValue, Metadata, PermissionRuleset, Session } from '@/lib/pi/model';
import { isOperatorChildSession, permissionsAfterTakeOver } from '@/lib/sessionOperatorChild';


const MetadataRecordSchema = z.record(z.string(), z.json());

const asRecord = (value: JsonValue | undefined): Metadata | null => {
  const parsed = MetadataRecordSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

export function withoutSourceOwnedLinks(metadata: Metadata): Metadata {
  const namespace = asRecord(metadata.pialo);
  if (!namespace) return metadata;
  const next: Metadata = { ...namespace };
  delete next.btwSessionID;
  delete next.reviewSessionID;
  if (next.kind === 'btw') {
    delete next.kind;
    delete next.originalSessionID;
    delete next.btwBoundaryMessageID;
  }
  if (next.kind === 'scheduled') delete next.kind;
  if (next.kind === 'operator-child') {
    delete next.kind;
    delete next.parentID;
  }
  if (Object.keys(next).length === Object.keys(namespace).length) return metadata;
  const result: Metadata = { ...metadata };
  if (Object.keys(next).length > 0) {
    result.pialo = next;
  } else {
    delete result.pialo;
  }
  return result;
}

export interface ForkInheritanceDeps {
  patchMetadata: (sessionId: string, updater: (metadata: Metadata) => Metadata) => Promise<void>;
  setPermissions: (sessionId: string, permissions: PermissionRuleset) => Promise<void>;
}

const hasSourceOwnedLinks = (fork: Session): boolean =>
  fork.metadata !== undefined && withoutSourceOwnedLinks(fork.metadata) !== fork.metadata;

export async function applyForkInheritance(
  sourceSessionId: string,
  fork: Session,
  deps: ForkInheritanceDeps,
): Promise<void> {
  if (isOperatorChildSession(fork)) {
    await deps.setPermissions(fork.id, permissionsAfterTakeOver(fork.permissions))
      .catch((error) => console.warn('[fork] failed to give the fork its question tool back', error));
  }
  if (!hasSourceOwnedLinks(fork)) return;
  try {
    await deps.patchMetadata(fork.id, (metadata) => withoutSourceOwnedLinks(metadata));
  } catch (error) {
    console.warn('[fork] failed to update the fork metadata', error);
  }
}
