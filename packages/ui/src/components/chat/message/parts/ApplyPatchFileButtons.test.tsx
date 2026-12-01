import { describe, expect, test } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { ApplyPatchFileButtons } from './ApplyPatchFileButtons';

const makePatch = (path: string, line: number, before: string, after: string) => [
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -${line} +${line} @@`,
    `-${before}`,
    `+${after}`,
].join('\n');

// the host 2.x `patch` reports each touched file as a FileDiff record.
const files = [
    {
        file: '/workspace/project/src/first.ts',
        patch: makePatch('src/first.ts', 4, 'first old', 'first new'),
        additions: 1,
        deletions: 1,
        status: 'modified',
    },
    {
        file: 'src/second.ts',
        patch: makePatch('src/second.ts', 12, 'second old', 'second new'),
        additions: 1,
        deletions: 1,
        status: 'modified',
    },
    {
        file: 'src/gone.ts',
        patch: '',
        additions: 0,
        deletions: 3,
        status: 'deleted',
    },
];

describe('ApplyPatchFileButtons', () => {
    test('renders file names and project-relative paths including deleted files', () => {
        const markup = renderToStaticMarkup(
            <ApplyPatchFileButtons
                currentDirectory="/workspace/project"
                metadata={{ files }}
            />,
        );

        expect(markup).toContain('title="src/first.ts"');
        expect(markup).toContain('title="src/second.ts"');
        expect(markup).toContain('title="src/gone.ts"');
        expect(markup).not.toContain('<button');
    });

    test('keeps legacy patch paths and move destinations visible', () => {
        const markup = renderToStaticMarkup(
            <ApplyPatchFileButtons
                currentDirectory="/workspace/project"
                metadata={{ files: [
                    { filePath: '/workspace/project/old.ts', movePath: '/workspace/project/new.ts' },
                    { relativePath: 'legacy.ts' },
                ] }}
            />,
        );
        expect(markup).toContain('title="new.ts"');
        expect(markup).toContain('title="legacy.ts"');
    });

});
