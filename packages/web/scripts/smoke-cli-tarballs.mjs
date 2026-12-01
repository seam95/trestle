import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const webRoot = fileURLToPath(new URL('../', import.meta.url));
const workspace = path.resolve(webRoot, '../..');
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const web = readJson(path.join(webRoot, 'package.json'));
const workspaceManifest = readJson(path.join(workspace, 'package.json'));

if (process.argv.includes('--check-publish')) {
  const locallyPatched = Object.keys(workspaceManifest.patchedDependencies ?? {}).filter((entry) => {
    const separator = entry.lastIndexOf('@');
    return web.dependencies[entry.slice(0, separator)] === entry.slice(separator + 1);
  });
  if (locallyPatched.length > 0) {
    console.log(`CLI publication is deferred until these dependencies include the workspace fixes: ${locallyPatched.join(', ')}`);
  }
  const output = process.env.GITHUB_OUTPUT;
  if (output) fs.appendFileSync(output, `ready=${locallyPatched.length === 0}\n`);
  else process.exitCode = locallyPatched.length > 0 ? 1 : 0;
} else {
  const [contractsInput, webInput] = process.argv.slice(2);
  if (!contractsInput || !webInput) throw new Error('Pass the contracts and web tarball paths');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-cli-install-'));
  const run = (command, args, options = {}) => {
    const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', timeout: 120_000, ...options });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${command} exited with ${result.status ?? result.signal}`);
  };
  try {
    const manifest = (file) => {
      const result = spawnSync('tar', ['-xOf', file, 'package/package.json'], { encoding: 'utf8', timeout: 10_000 });
      if (result.status !== 0) throw new Error('Could not read the tarball manifest');
      return JSON.parse(result.stdout);
    };
    const tarballs = [path.resolve(contractsInput), path.resolve(webInput)];
    const [contracts, server] = tarballs.map(manifest);
    assert.equal(contracts.name, '@pialo/contracts');
    assert.equal(server.name, '@pialo/web');
    assert.equal(server.version, contracts.version);
    assert.equal(server.dependencies[contracts.name], contracts.version);
    fs.writeFileSync(path.join(root, 'package.json'), '{"private":true}\n');
    const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, npm_config_registry: 'https://registry.npmjs.org/' };
    run('npm', ['install', '--no-audit', '--no-fund', ...tarballs], { env });
    const executable = path.join(root, 'node_modules', '.bin', 'pialo');
    run(process.execPath, [path.join(webRoot, 'scripts', 'smoke-server-build.mjs'), '--installed-cli', executable, contracts.version]);
  } finally {
    fs.rmSync(root, { force: true, recursive: true });
  }
}
