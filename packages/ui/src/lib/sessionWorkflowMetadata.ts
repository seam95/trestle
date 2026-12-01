import { z } from 'zod';

import { parseMetadata } from '@/lib/metadataParse';
import type { Session } from '@/lib/pi/model';

const workflowAgentMarkSchema = z.object({ pialo: z.object({ kind: z.literal('workflow-agent') }) });

export const isWorkflowAgentSession = (session: Session | null | undefined): boolean => (
  parseMetadata(workflowAgentMarkSchema, session?.metadata).success
);
