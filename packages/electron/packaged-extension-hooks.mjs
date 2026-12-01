import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';

export const PACKAGED_EXTENSION_PACKAGES = Object.freeze([
  '@earendil-works/pi-coding-agent',
  '@earendil-works/pi-agent-core',
  '@earendil-works/pi-ai',
  '@earendil-works/pi-tui',
  'typebox',
  '@sinclair/typebox',
]);

const PACKAGE_SUBPATH_PREFIXES = Object.freeze([
  '@earendil-works/pi-ai/',
  'typebox/',
  '@sinclair/typebox/',
]);

const isWhitelisted = (specifier) => (
  PACKAGED_EXTENSION_PACKAGES.includes(specifier)
  || PACKAGE_SUBPATH_PREFIXES.some((prefix) => specifier.startsWith(prefix)
    && specifier.slice(prefix.length).split('/').every((segment) => segment && segment !== '.' && segment !== '..' && !/[\\%]/.test(segment)))
);

const expandHome = (value, home) => {
  if (value === '~') return home;
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(home, value.slice(2));
  return value;
};

export const defaultAgentDir = (env = process.env, home = os.homedir()) => {
  const explicit = env.PI_CODING_AGENT_DIR;
  if (explicit) return path.resolve(explicit.startsWith('file://') ? fileURLToPath(explicit) : expandHome(explicit, home));
  return path.join(home, '.pi', 'agent');
};

const realpathOrNull = (value) => {
  try {
    return fs.realpathSync.native(value);
  } catch {
    return null;
  }
};

const isPathWithin = (candidate, root, platform) => {
  const from = platform === 'win32' ? root.toLowerCase() : root;
  const to = platform === 'win32' ? candidate.toLowerCase() : candidate;
  const relative = path.relative(from, to);
  return relative !== ''
    && relative !== '..'
    && !relative.startsWith(`..${path.sep}`)
    && !path.isAbsolute(relative);
};

export const isTrustedExtensionParent = (parentUrl, options = {}) => {
  const platform = options.platform ?? process.platform;
  const agentDir = path.resolve(options.agentDir ?? defaultAgentDir());
  let parentPath;
  try {
    parentPath = fileURLToPath(parentUrl);
  } catch {
    return false;
  }
  const realParentPath = realpathOrNull(parentPath);
  if (realParentPath === null) return false;
  const realAgentDir = realpathOrNull(agentDir);
  if (realAgentDir && isPathWithin(realParentPath, path.join(realAgentDir, 'extensions'), platform)) return true;

  for (let root = path.dirname(realParentPath); root !== path.dirname(root); root = path.dirname(root)) {
    const piDir = path.dirname(root);
    const normalize = (segment) => platform === 'win32' ? segment.toLowerCase() : segment;
    if (normalize(path.basename(root)) !== 'extensions' || normalize(path.basename(piDir)) !== '.pi') continue;
    return options.isProjectTrusted?.(path.dirname(piDir)) === true;
  }
  return false;
};

const hostTargetFor = (specifier, { resolveHost, extensionViewUrl, cache }) => {
  if (cache.has(specifier)) return cache.get(specifier);
  let url;
  try {
    if (specifier === '@earendil-works/pi-ai' || specifier === '@earendil-works/pi-ai/compat') {
      url = extensionViewUrl();
    } else if (specifier.startsWith('@sinclair/typebox/')) {
      url = resolveHost(`typebox/${specifier.slice('@sinclair/typebox/'.length)}`);
    } else if (specifier === '@sinclair/typebox') {
      url = resolveHost('typebox');
    } else {
      url = resolveHost(specifier);
    }
  } catch {
    url = undefined;
  }
  cache.set(specifier, url);
  return url;
};

export const createPackagedExtensionHooks = ({
  resolveHost = (specifier) => import.meta.resolve(specifier),
  agentDir,
  isProjectTrusted,
  platform = process.platform,
  logger = console,
} = {}) => {
  let extensionView;
  const extensionViewUrl = () => {
    if (extensionView === undefined) {
      extensionView = new URL('./core/extensions/pi-ai-extension-view.js', resolveHost('@earendil-works/pi-coding-agent')).href;
    }
    return extensionView;
  };
  const cache = new Map();

  const resolve = (specifier, context, nextResolve) => {
    if (!isWhitelisted(specifier)) return nextResolve(specifier, context);
    let url;
    try {
      if (isTrustedExtensionParent(context.parentURL, { agentDir, isProjectTrusted, platform })) {
        url = hostTargetFor(specifier, { resolveHost, extensionViewUrl, cache });
      }
    } catch (error) {
      logger.warn?.('[electron] packaged extension module resolution failed:', error);
    }
    return url === undefined ? nextResolve(specifier, context) : { url, shortCircuit: true };
  };

  return { resolve };
};

export const registerPackagedExtensionHooks = (options = {}) => {
  const hooks = createPackagedExtensionHooks(options);
  return (options.registerHooks ?? registerHooks)(hooks);
};
