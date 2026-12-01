
import { z } from 'zod';

export const diffCommentOriginSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('commit'), hash: z.string().min(1) }),
    z.object({ kind: z.literal('branch'), baseRef: z.string().min(1), headRef: z.string().min(1) }),
    z.object({
        kind: z.literal('change-request'),
        provider: z.string().optional(),
        number: z.number().int().positive(),
        repository: z.string().min(1).optional(),
        revision: z.string().min(1).optional(),
    }),
]);

export type DiffCommentOrigin = z.infer<typeof diffCommentOriginSchema>;

type DiffCommentSource =
    | { kind: 'working-tree'; scope?: string }
    | { kind: 'commit'; hash: string }
    | { kind: 'branch'; baseRef: string; headRef: string }
    | { kind: 'pr'; number: number; sourceRepo?: { owner: string; repo: string }; revision?: string };

const shortHash = (hash: string) => hash.slice(0, 10);

export function diffCommentOriginFromSource(
    source: DiffCommentSource | null | undefined,
    changeRequest?: { provider?: string | null; revision?: string | null },
): DiffCommentOrigin | undefined {
    if (!source) return undefined;
    switch (source.kind) {
        case 'working-tree':
            return undefined;
        case 'commit':
            return { kind: 'commit', hash: source.hash };
        case 'branch':
            return { kind: 'branch', baseRef: source.baseRef, headRef: source.headRef };
        case 'pr': {
            const origin: DiffCommentOrigin = { kind: 'change-request', number: source.number };
            if (changeRequest?.provider) origin.provider = changeRequest.provider;
            if (source.sourceRepo) origin.repository = `${source.sourceRepo.owner}/${source.sourceRepo.repo}`;
            const revision = source.revision ?? changeRequest?.revision;
            if (revision) origin.revision = revision;
            return origin;
        }
    }
}

export function diffCommentOriginKey(origin: DiffCommentOrigin | undefined): string {
    if (!origin) return '';
    switch (origin.kind) {
        case 'commit':
            return `commit:${origin.hash}`;
        case 'branch':
            return `branch:${origin.baseRef}...${origin.headRef}`;
        case 'change-request':
            return `cr:${origin.provider ?? ''}:${origin.repository ?? ''}:${origin.number}`;
    }
}

const changeRequestReference = (origin: Extract<DiffCommentOrigin, { kind: 'change-request' }>) => `#${origin.number}`;

function diffCommentOriginLabel(origin: DiffCommentOrigin): string {
    switch (origin.kind) {
        case 'commit':
            return shortHash(origin.hash);
        case 'branch':
            return origin.headRef;
        case 'change-request':
            return changeRequestReference(origin);
    }
}

export function describeDiffCommentOrigin(origin: DiffCommentOrigin): string {
    switch (origin.kind) {
        case 'commit':
            return `in commit ${shortHash(origin.hash)}`;
        case 'branch':
            return `in the changes of branch \`${origin.headRef}\` compared with \`${origin.baseRef}\``;
        case 'change-request': {
            const noun = 'pull request';
            const repository = origin.repository ? ` in ${origin.repository}` : '';
            const revision = origin.revision ? ` at commit ${shortHash(origin.revision)}` : '';
            return `in ${noun} ${changeRequestReference(origin)}${repository}${revision}`;
        }
    }
}

export function fileWithDiffCommentOrigin(file: string, origin: DiffCommentOrigin | undefined): string {
    return origin ? `${file} (${diffCommentOriginLabel(origin)})` : file;
}
