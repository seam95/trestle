import { z } from 'zod';
import type { Metadata } from '@/lib/pi/model';

const pialoSchema = z.object({ pialo: z.record(z.string(), z.json()) });


export function withUserWorkTitle(metadata: Metadata, title: string): Metadata {
  const namespace = pialoSchema.safeParse(metadata).data?.pialo ?? {};
  return { ...metadata, pialo: { ...namespace, workTitle: { title, by: 'user' } } };
}
