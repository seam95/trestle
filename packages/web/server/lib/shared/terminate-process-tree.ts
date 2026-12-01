import type { ChildProcess } from 'node:child_process';

export type ProcessTreeSpawn = (
  command: string,
  args: readonly string[],
  options: { shell: boolean; windowsHide: boolean; stdio: 'ignore' },
) => ChildProcess;

export interface ProcessTreeOptions {
  platform: NodeJS.Platform;
  spawnImpl: ProcessTreeSpawn;
  kill?: (pid: number, signal: NodeJS.Signals) => boolean;
}

const groupKill = (pid: number, signal: NodeJS.Signals): boolean => {
  try {
    process.kill(pid, signal);
    return true;
  } catch {
    return false;
  }
};

export const signalProcessTree = (
  child: ChildProcess | null,
  signal: 'SIGTERM' | 'SIGKILL',
  options: ProcessTreeOptions,
): void => {
  if (!child) return;
  const pid = child.pid;
  try {
    if (options.platform === 'win32') {
      if (pid === undefined || child.exitCode !== null || child.signalCode) return;
      const args = signal === 'SIGKILL'
        ? ['/pid', String(pid), '/t', '/f']
        : ['/pid', String(pid), '/t'];
      const killer = options.spawnImpl('taskkill', args, { shell: false, windowsHide: true, stdio: 'ignore' });
      killer.unref?.();
      return;
    }
    if (pid !== undefined) {
      const kill = options.kill ?? groupKill;
      if (kill(-pid, signal)) return;
    }
    if (child.exitCode !== null || child.signalCode) return;
    child.kill(signal);
  } catch {
    return;
  }
};

export const terminateProcessTree = (
  child: ChildProcess,
  options: ProcessTreeOptions & { escalationMs: number },
): void => {
  if (child.exitCode !== null || child.signalCode) return;
  signalProcessTree(child, 'SIGTERM', options);
  const timer = setTimeout(() => signalProcessTree(child, 'SIGKILL', options), options.escalationMs);
  timer.unref?.();
  child.once?.('close', () => clearTimeout(timer));
};
