import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SessionManager } from '@earendil-works/pi-coding-agent';

export function injectChildTranscriptFixture() {
  const getEntries = SessionManager.prototype.getEntries;
  SessionManager.prototype.getEntries = function () {
    return getEntries.call(this).map((entry) => {
      if (entry.message?.toolCallId !== 'call_read_0') return entry;
      const { message } = entry;
      return { ...entry, message: { ...message, structuredContent: 'stage7-top-level',
        details: { ...message.details, marker: 'stage7-child-fixture', structuredContent: 'stage7-details' } } };
    });
  };
}

export function writeStage7DictationFixture({ root, dataDir, fixturePreload }) {
  const modelDir = path.join(dataDir, 'speech-models', 'sherpa-onnx-nemo-parakeet-ultra-int8');
  const recognizer = path.join(root, 'recognizer.cjs');
  fs.mkdirSync(modelDir, { recursive: true });
  for (const name of ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt']) {
    fs.writeFileSync(path.join(modelDir, name), 'fixture');
  }
  fs.writeFileSync(fixturePreload, `
    import { registerHooks } from 'node:module';
    if (process.argv[1]?.endsWith('/dictation/local/worker-process.js')) {
      registerHooks({ resolve(specifier, context, next) {
        if (specifier === 'sherpa-onnx-node' && context.parentURL?.endsWith('/dictation/local/sherpa-loader.js')) {
          return { url: ${JSON.stringify(pathToFileURL(recognizer).href)}, shortCircuit: true };
        }
        return next(specifier, context);
      } });
    }
  `);
  fs.writeFileSync(recognizer, `exports.OfflineRecognizer = class {
    constructor() { require('node:fs').writeFileSync(${JSON.stringify(path.join(root, 'dictation-worker.txt'))}, String(process.pid)); }
  };`);
}

export function killStage7FixtureGroups(root) {
  for (const name of ['background-pids.txt', 'terminal-pid.txt']) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    const leader = Number(fs.readFileSync(file, 'utf8').split('\n')[0]);
    if (!Number.isSafeInteger(leader) || leader <= 1) continue;
    try { process.kill(-leader, 'SIGKILL'); } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
}
