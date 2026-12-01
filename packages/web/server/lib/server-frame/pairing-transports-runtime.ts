import type { Request } from '../shared/http-contracts.js';
import { isString } from '../shared/object-guards.js';
import { isNetworkExposedBindHost } from '../security/bind-host.js';

export interface PairingTransportDependencies {
  os: typeof import('node:os');
  port: number;
  advertisedLanUrl: string | null;
  effectiveBindHost: string | undefined;
  getActivePort: () => number | undefined;
}

export interface PairingTransports {
  local: string;
  lan: string | null;
  relayAvailable: boolean;
}

export interface PairingTransportRuntime {
  resolvePairingTransports: (req: Request) => PairingTransports;
  resolveDirectLanUrls: (req: Request) => string[];
}

function requestReachedLanAddress(req: Request): string | null {
  const raw = isString(req?.socket?.localAddress) ? req.socket.localAddress : '';
  const address = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(address)) return null;
  if (address.startsWith('127.')) return null;
  return address;
}

function formatHost(host: string): string {
  return host.includes(':') ? `[${host}]` : host;
}

export function createPairingTransportRuntime(
  dependencies: PairingTransportDependencies,
): PairingTransportRuntime {
  const { os, port, advertisedLanUrl, effectiveBindHost, getActivePort } = dependencies;
  const activePort = () => getActivePort() || port;

  const resolvePairingTransports = (req: Request): PairingTransports => {
    const currentPort = activePort();
    const local = `http://127.0.0.1:${currentPort}`;
    if (advertisedLanUrl) {
      return { local, lan: advertisedLanUrl, relayAvailable: true };
    }
    let lanHost: string | null = null;
    if (isNetworkExposedBindHost(effectiveBindHost ?? '')) {
      lanHost = requestReachedLanAddress(req);
      try {
        if (!lanHost) {
          for (const list of Object.values(os.networkInterfaces())) {
            for (const entry of (list || [])) {
              if (entry.family === 'IPv4' && !entry.internal) {
                lanHost = entry.address;
                break;
              }
            }
            if (lanHost) break;
          }
        }
      } catch {
        lanHost = null;
      }
    } else {
      const host = String(effectiveBindHost || '').toLowerCase();
      if (host && host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
        lanHost = effectiveBindHost ?? null;
      }
    }
    const lan = lanHost ? `http://${formatHost(lanHost)}:${currentPort}` : null;
    return { local, lan, relayAvailable: true };
  };

  const resolveDirectLanUrls = (req: Request): string[] => {
    if (advertisedLanUrl) return [advertisedLanUrl];
    const currentPort = activePort();
    const urls: string[] = [];
    const push = (host: string | null | undefined) => {
      if (!isString(host) || !host) return;
      const url = `http://${formatHost(host)}:${currentPort}`;
      if (!urls.includes(url)) urls.push(url);
    };
    if (isNetworkExposedBindHost(effectiveBindHost ?? '')) {
      push(requestReachedLanAddress(req));
      try {
        for (const list of Object.values(os.networkInterfaces())) {
          for (const entry of (list || [])) {
            if (entry.family === 'IPv4' && !entry.internal) push(entry.address);
          }
        }
      } catch {
        return urls;
      }
    } else {
      const host = String(effectiveBindHost || '').toLowerCase();
      if (host && host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
        push(effectiveBindHost);
      }
    }
    return urls;
  };

  return { resolvePairingTransports, resolveDirectLanUrls };
}
