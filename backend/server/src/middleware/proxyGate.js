import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { ipKeyGenerator } from 'express-rate-limit';
import { HttpError } from './errors.js';

export const SECRET_HEADER = 'x-proxy-secret';

const digest = (value) => createHash('sha256').update(value).digest();

/** First address in a comma-separated header, if it is a valid IP. */
function firstIp(value) {
  const ip = (value ?? '').split(',')[0].trim();
  return isIP(ip) ? ip : null;
}

/**
 * Guards /api and works out the visitor's IP address.
 *
 * With a secret (production): only requests carrying the secret header pass. Vercel
 * adds it when forwarding /api, so calls straight to the backend's own address get
 * 403. The visitor's IP is then read from `ipHeader`, which Vercel sets itself and
 * visitors can't fake (Vercel overwrites forwarded-for headers).
 *
 * Without a secret (local development): every request passes and the IP is the
 * connecting socket's. X-Forwarded-For is never trusted, so it can't be spoofed.
 *
 * Sets req.clientIp. The secret header is removed so nothing downstream can log it.
 * @param {{secret?: string, ipHeader: string}} options
 */
export function proxyGate({ secret, ipHeader }) {
  const expected = secret ? digest(secret) : null;
  return (req, _res, next) => {
    const socketIp = req.socket.remoteAddress ?? 'unknown';
    if (!expected) {
      req.clientIp = socketIp;
      return next();
    }
    const given = req.get(SECRET_HEADER);
    delete req.headers[SECRET_HEADER];
    // Compare fixed-length digests in constant time, so timing reveals nothing about the secret.
    if (!given || !timingSafeEqual(digest(given), expected)) {
      throw new HttpError(403, 'DIRECT_ACCESS_FORBIDDEN', 'This API only accepts requests from the website.');
    }
    req.clientIp = firstIp(req.get(ipHeader)) ?? socketIp;
    next();
  };
}

/** Rate-limit key: the visitor's IP (IPv6 grouped by /56, so one user can't rotate addresses). */
export const clientKey = (req) => ipKeyGenerator(req.clientIp ?? req.socket.remoteAddress ?? 'unknown');
