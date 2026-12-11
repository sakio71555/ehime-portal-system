import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { buildCollectionSubmission } from './portal-collection-worker.mjs';

const origin = 'https://ehime-hojokin.jp';
const path = '/api/admin/collection-reviews/collect';

function send(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

async function readBody(request) {
  if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') throw Error('content_type');
  const parts = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size > 4096) throw Error('body_size');
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

export function collectionHandler({ client, build = buildCollectionSubmission }) {
  let running = false;
  return async (request, response) => {
    if (request.url !== path) return send(response, 404, { error: 'not_found' });
    if (request.method !== 'POST') return send(response, 405, { error: 'method_not_allowed' });
    if (request.headers.origin !== origin) return send(response, 403, { error: 'origin_required' });
    const token = request.headers.authorization?.match(/^Bearer ([\w.-]{20,2048})$/)?.[1];
    if (!token) return send(response, 401, { error: 'admin_required' });
    let user;
    try {
      const { data, error } = await client.auth.getUser(token);
      if (!error) user = data?.user;
    } catch {
      return send(response, 503, { error: 'auth_unavailable' });
    }
    if (!user) return send(response, 401, { error: 'admin_required' });
    if (user.is_anonymous || user.app_metadata?.portal_role !== 'admin') return send(response, 403, { error: 'admin_required' });
    if (running) return send(response, 409, { error: 'collection_already_running' });
    running = true;
    try {
      let input;
      try {
        input = await readBody(request);
      } catch {
        return send(response, 400, { error: 'invalid_input' });
      }
      const { target, parent = null, note = null, guidance = false } = input || {};
      const params = await build({ target, actor: user.id, parent, note, guidance });
      const { data, error } = await client.rpc('portal_stage_collection_review', params);
      if (error) {
        console.error('Collection staging rejected:', error.code);
        return send(response, 409, { error: 'collection_not_staged' });
      }
      return send(response, 200, { id: data });
    } catch (error) {
      return send(response, error.statusCode === 400 ? 400 : 502, { error: 'collection_failed' });
    } finally {
      running = false;
    }
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_KEY: key } = process.env;
  if (!url || !key) throw new Error('Missing collection administrator configuration');
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  createServer(collectionHandler({ client })).listen(3102, '127.0.0.1');
}
