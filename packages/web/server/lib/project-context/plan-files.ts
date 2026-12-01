import { constants } from 'node:fs';
import type fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

import { hasErrorCode } from '../shared/guards.js';

type PlanFs = Pick<typeof fs, 'open' | 'lstat' | 'rename' | 'rm' | 'writeFile'>;

export const createPlanFiles = (fs: PlanFs) => {
  const exists = async (file: string) => {
    const stats = await fs.lstat(file).catch((error) => {
      if (hasErrorCode(error, 'ENOENT')) return null;
      throw error;
    });
    if (stats && !stats.isFile()) throw new Error('A plan must be a regular Markdown file');
    return stats !== null;
  };

  const read = async (file: string) => {
    if (!await exists(file)) return null;
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      if (!(await handle.stat()).isFile()) throw new Error('A plan must be a regular Markdown file');
      return await handle.readFile('utf8');
    } finally {
      await handle.close();
    }
  };

  const replace = async (file: string, raw: string) => {
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporary, raw, { flag: 'wx', encoding: 'utf8' });
      await fs.rename(temporary, file);
    } finally {
      await fs.rm(temporary, { force: true });
    }
  };

  return { exists, read, replace };
};
