import os from 'node:os';
import path from 'node:path';
import { assignInjectedEnv } from '@pialo/web/server/lib/injected-env.js';

export function configureDevDataDir(env, packaged, home = os.homedir()) {
  if (packaged || env.PIALO_DATA_DIR?.trim()) return;
  assignInjectedEnv(env, {
    PIALO_DATA_DIR: path.join(home, '.config', 'pialo-dev'),
  });
}
