import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { canaryBuildConfig } from './canary-build-config.mjs';
import { resolveTargetArchitecture } from './target-architecture.mjs';

const env = { ...process.env };
const builderArgs = process.argv.slice(2);
const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const releaseConfig = () => JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8')).build;
const offline = env.PIALO_DISABLE_NOTARIZE === '1';

let effectiveConfig = null;
if (env.PIALO_DESKTOP_CHANNEL === 'canary') {
  effectiveConfig = canaryBuildConfig(releaseConfig());
  console.log('[electron] building Canary: the release app with the Canary icons');
}

if (offline) {
  if (builderArgs.some((arg) => /^(?:-c|--c(?:onfig)?(?:[.=]|$))/.test(arg))) {
    throw new Error('Offline packaging uses the project build configuration with ad-hoc signing and notarization disabled.');
  }
  for (const name of Object.keys(env)) {
    if (
      name.startsWith('CSC_')
      || name.startsWith('APPLE_')
      || name.startsWith('WIN_CSC_')
      || name.startsWith('WINDOWS_CSC_')
      || name.startsWith('WIN_CI_')
      || name === 'NOTARYTOOL_PROFILE'
    ) {
      delete env[name];
    }
  }
  env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  const base = effectiveConfig ?? releaseConfig();
  effectiveConfig = {
    ...base,
    afterPack: path.resolve(packageDir, base.afterPack),
    mac: {
      ...base.mac,
      entitlements: path.resolve(packageDir, base.mac.entitlements),
      entitlementsInherit: path.resolve(packageDir, base.mac.entitlementsInherit),
      identity: '-',
      timestamp: 'none',
      notarize: false,
    },
    dmg: { ...base.dmg, sign: false },
  };
  console.log('[electron] offline packaging: ad-hoc macOS signature, notarization disabled, signing environment cleared');
}

if (effectiveConfig) {
  const configPath = path.join(packageDir, '.cache', 'builder-config.json');
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, `${JSON.stringify(effectiveConfig, null, 2)}\n`);
  builderArgs.unshift('--config', configPath);
}

const targetArchitecture = resolveTargetArchitecture({ environment: env, builderArgs });

if (process.platform === 'win32' && !env.CSC_LINK && !env.WINDOWS_CSC_LINK) {
  env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  console.log('[electron] Windows code signing disabled; building unsigned installer.');
}

const bunBinaryCandidates = [
  process.env.npm_execpath,
  process.env.BUN_INSTALL ? path.join(process.env.BUN_INSTALL, 'bin', process.platform === 'win32' ? 'bun.exe' : 'bun') : null,
  process.platform === 'win32' ? 'bun.exe' : 'bun',
].filter(Boolean);

const bunBinary = bunBinaryCandidates.find((candidate) => {
  if (path.basename(candidate).toLowerCase().startsWith('bun')) {
    return candidate === 'bun' || candidate === 'bun.exe' || fs.existsSync(candidate);
  }
  return false;
}) || (process.platform === 'win32' ? 'bun.exe' : 'bun');

if (process.platform === 'linux' && !builderArgs.some((argument) => (
  argument === '--x64' || argument === '--arm64' || argument === '--arch' || argument.startsWith('--arch=')
))) {
  builderArgs.push(`--${targetArchitecture.electronBuilder}`);
}

const offlineCwd = offline ? fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-offline-builder-')) : undefined;
const command = offline ? process.execPath : bunBinary;
const args = offline
  ? [createRequire(import.meta.url).resolve('electron-builder/cli.js'), ...builderArgs, '--projectDir', packageDir]
  : ['x', 'electron-builder', ...builderArgs];
const child = spawn(command, args, {
  cwd: offlineCwd,
  env,
  stdio: 'inherit',
});
const cleanup = () => { if (offlineCwd) fs.rmSync(offlineCwd, { recursive: true, force: true }); };

child.on('exit', (code, signal) => {
  cleanup();
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});

child.on('error', (error) => {
  cleanup();
  console.error('[electron] failed to start electron-builder:', error);
  process.exit(1);
});
