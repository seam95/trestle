export const isUpdateChannel = (value) => value === 'stable' || value === 'canary';

export const isCanaryVersion = (version) => /-canary\./.test(String(version ?? ''));

export const normalizeUpdateChannel = (value, appVersion) => {
  if (isUpdateChannel(value)) return value;
  return isCanaryVersion(appVersion) ? 'canary' : 'stable';
};

const isLoopbackHostname = (hostname) => {
  if (hostname === '::1' || hostname === '[::1]') return true;
  const octets = hostname.split('.');
  if (octets.length !== 4 || octets.some((octet) => !/^\d{1,3}$/.test(octet))) return false;
  const values = octets.map(Number);
  return values[0] === 127 && values.every((value) => value <= 255);
};

export const parseLoopbackUpdaterUrl = (value) => {
  if (!value) return null;
  try {
    const url = new URL(value);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:')
      || !isLoopbackHostname(url.hostname)
      || url.username
      || url.password
      || url.search
      || url.hash) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
};

const parseConfiguredUpdaterUrl = (value) => {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
};

/**
 * A packaged app has no updater until an operator configures a feed. The
 * loopback test URL only applies to an explicit E2E build.
 */
export const resolveUpdaterFeed = ({
  environment = process.env,
  testBuild = false,
} = {}) => {
  if (environment.PIALO_E2E === '1' && testBuild === true) {
    const e2eUrl = parseLoopbackUpdaterUrl(environment.PIALO_UPDATER_E2E_URL);
    if (e2eUrl) return { provider: 'generic', url: e2eUrl };
  }

  const url = parseConfiguredUpdaterUrl(environment.PIALO_UPDATER_URL);
  return url ? { provider: 'generic', url } : null;
};
