import { isString } from '../shared/object-guards.js';
import type { Request } from '../shared/http-contracts.js';

export const requestOrigin = (req: Request) => {
  const forwardedProto = isString(req.headers?.['x-forwarded-proto'])
    ? req.headers['x-forwarded-proto'].split(',')[0]?.trim()
    : '';
  const protocol = forwardedProto || (req.socket && 'encrypted' in req.socket && req.socket.encrypted ? 'https' : 'http');
  const host = isString(req.headers?.host) ? req.headers.host.trim() : '';
  if (!host) return null;
  return `${protocol}://${host}`;
};
