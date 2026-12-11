import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import {
  createPublicSubsidyReader, InvalidReadQuery, isPublicId, parseSearchParams,
} from '../server/public-subsidy-reader.mjs';

const digest = value => createHash('sha256').update(value).digest();
const tokenPattern = /^[A-Za-z0-9._~-]{32,256}$/;

export function createSubsidyReadHandler({ reader, token, now = Date.now, perMinute = 60 }) {
  if (!tokenPattern.test(token || '')) throw new Error('A distinct read API token of 32–256 URL-safe characters is required.');
  const tokenDigest = digest(token);
  let reset = 0;
  let used = 0;
  let active = 0;
  return async (req, res) => {
    const send = (status, body, headers) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', ...headers,
      });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body));
    };
    const fail = (status, code, headers) => send(status, { error: { code } }, headers);
    const input = typeof req.headers.authorization === 'string' ? req.headers.authorization.match(/^Bearer ([A-Za-z0-9._~-]{32,256})$/i)?.[1] : null;
    if (!input || !timingSafeEqual(tokenDigest, digest(input))) {
      return fail(401, 'unauthorized', { 'WWW-Authenticate': 'Bearer' });
    }
    const epoch = now();
    if (epoch >= reset) { used = 0; reset = epoch + 60_000; }
    if (used >= perMinute || active >= 6) {
      return fail(429, 'rate_limit', { 'Retry-After': used >= perMinute ? String(Math.ceil((reset - epoch) / 1000)) : '1' });
    }
    used++;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return fail(405, 'method_not_allowed', { Allow: 'GET, HEAD' });
    }
    if (typeof req.url !== 'string' || req.url.length > 2048 || !req.url.startsWith('/') || req.url.startsWith('//')) {
      return fail(400, 'invalid_query');
    }
    active++;
    try {
      const url = new URL(req.url, 'http://localhost');
      const observedAt = new Date(epoch);
      const meta = { observedAt: observedAt.toISOString() };
      if (url.pathname === '/v1/subsidies') {
        const result = await reader.search(parseSearchParams(url.searchParams), observedAt);
        return send(200, { data: result.items, meta: { ...meta, nextCursor: result.nextCursor } });
      }
      const match = url.pathname.match(/^\/v1\/subsidies\/([^/]+)(\/evidence)?$/);
      if (!match) return fail(404, 'not_found');
      if (!isPublicId(match[1]) || url.search) return fail(400, 'invalid_query');
      const data = match[2] ? await reader.evidence(match[1]) : await reader.detail(match[1], observedAt);
      return data ? send(200, { data, meta }) : fail(404, 'not_found');
    } catch (error) {
      if (error instanceof InvalidReadQuery) return fail(400, 'invalid_query');
      return fail(503, 'temporarily_unavailable', { 'Retry-After': '30' });
    } finally {
      active--;
    }
  };
}

export function createReadApiClient(url, key) {
  const target = new URL(url);
  if (target.username || target.password || target.search || target.hash || target.pathname !== '/' ||
      !(target.protocol === 'https:' || (target.protocol === 'http:' && target.hostname === '127.0.0.1'))) {
    throw new Error('Supply an explicit HTTPS Supabase origin or local loopback origin.');
  }
  let role;
  if (typeof key === 'string' && key.split('.').length === 3) {
    try { role = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role; } catch { /* Reject invalid keys. */ }
  }
  if (typeof key !== 'string' || !(/^sb_publishable_[A-Za-z0-9_-]+$/.test(key) || role === 'anon')) {
    throw new Error('A Supabase publishable or anon key is required; privileged keys are not accepted.');
  }
  return createClient(target.href, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch(input, init = {}) {
      const timeout = AbortSignal.timeout(8000);
      return fetch(input, { ...init, signal: init.signal ? AbortSignal.any([timeout, init.signal]) : timeout });
    } },
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const client = createReadApiClient(process.env.PORTAL_API_SUPABASE_URL, process.env.PORTAL_API_SUPABASE_ANON_KEY);
  const token = process.env.PORTAL_READ_API_TOKEN;
  const port = Number(process.env.PORTAL_READ_API_PORT || 3181);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid API port');
  createServer(createSubsidyReadHandler({ reader: createPublicSubsidyReader(client), token }))
    .listen(port, '127.0.0.1', () => console.log(`Read-only API listening on http://127.0.0.1:${port}`));
}
