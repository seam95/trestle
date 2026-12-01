import { z } from 'zod';

const text = z.string().optional();

const entrySchema = z.object({
    id: z.string().optional(),
    title: text,
    body: text,
    text,
    completed: z.boolean().optional(),
    source: z.enum(['personal', 'shared']).optional(),
    path: text,
}).passthrough();

const dataSchema = z.object({
    projectId: text,
    notes: z.array(entrySchema).optional(),
    todos: z.array(entrySchema).optional(),
    plans: z.array(entrySchema).optional(),
    plan: entrySchema.optional(),
    note: entrySchema.optional(),
    todo: entrySchema.optional(),
    planId: text,
    shown: z.boolean().optional(),
    deleted: z.boolean().optional(),
    warning: text,
}).passthrough();

const envelopeSchema = z.object({
    ok: z.literal(true),
    action: z.enum(['knowledge.list', 'knowledge.save', 'knowledge.delete', 'knowledge.show']),
    data: dataSchema,
});

export type KnowledgeToolOutput = z.infer<typeof envelopeSchema>;
export type KnowledgeEntry = z.infer<typeof entrySchema>;

export function parseKnowledgeToolOutput(rawOutput: string): KnowledgeToolOutput | null {
    if (!rawOutput.trim()) return null;
    let parsed: unknown;
    try {
        parsed = JSON.parse(rawOutput);
    } catch {
        return null;
    }
    const result = envelopeSchema.safeParse(parsed);
    return result.success ? result.data : null;
}
