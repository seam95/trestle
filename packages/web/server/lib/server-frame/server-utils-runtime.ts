import { mergePathValues, pathLooksUserConfigured } from '../shared/path-utils.js';
import { isString } from '../shared/object-guards.js';

interface ServerUtilsDependencies {
  os: Pick<typeof import('node:os'), 'homedir'>;
  path: Pick<typeof import('node:path'), 'delimiter' | 'join'>;
  process: Pick<NodeJS.Process, 'platform' | 'env'>;
  getLoginShellPath: () => string | null;
}

export const createServerUtilsRuntime = (dependencies: ServerUtilsDependencies) => {
  const { os, path, process, getLoginShellPath } = dependencies;

  const getEnvValue = (name: string) => {
    const env = process.env || {};
    if (isString(env[name])) return env[name];
    const key = Object.keys(env).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
    return key && isString(env[key]) ? env[key] : '';
  };

  const buildAugmentedPath = () => {
    const currentPath = getEnvValue('PATH');
    const loginShellPath = getLoginShellPath();
    const home = os.homedir();
    const currentPathLooksUserConfigured = pathLooksUserConfigured(currentPath, home, path.delimiter);
    const primaryPath = currentPathLooksUserConfigured ? currentPath : loginShellPath;
    const fallbackPath = currentPathLooksUserConfigured ? loginShellPath : currentPath;

    if (!currentPath && !loginShellPath) {
      return '';
    }
    return mergePathValues(primaryPath, fallbackPath, path.delimiter);
  };

  return { buildAugmentedPath };
};
