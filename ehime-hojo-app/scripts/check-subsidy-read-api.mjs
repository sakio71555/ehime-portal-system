import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { createReadApiClient, createSubsidyReadHandler } from './serve-subsidy-read-api.mjs';
import { parseSearchParams } from '../server/public-subsidy-reader.mjs';
import { createFixtureSubsidyReader as fixtureReader } from './fixtures/portal-subsidy-reader.mjs';

const now = new Date('2026-12-11T04:00:00Z');
const search = values => parseSearchParams(new URLSearchParams(values));
const ref = field => ({ field, url: 'https://example.test/public.pdf', locator: 'p. 1', excerpt: 'not public' });

test('search follows stable cursors even across a whole page without matches', async () => {
  const rows = Array.from({ length: 203 }, (_, i) => ({
    public_id: String(i + 1),
    title: i < 200 ? '一般' : 'ＡＩ％支援',
    municipality: i === 202 ? '松山市' : '今治市',
    tags: ['デジタル'],
  }));
  const reader = fixtureReader(rows);
  const params = { limit: '1', q: 'AI%', municipality: '今治市', purpose: 'デジタル' };
  const first = await reader.search(search(params), now);
  assert.deepEqual(first, { items: [], nextCursor: '200' });
  const second = await reader.search(search({ ...params, cursor: first.nextCursor }), now);
  assert.equal(second.items[0].id, '201');
  const third = await reader.search(search({ ...params, cursor: second.nextCursor }), now);
  assert.equal(third.items[0].id, '202');
  assert.equal(third.nextCursor, null);
  for (const query of ['q=x&q=y', 'q=%00abc', 'limit=0', 'limit=51', 'cursor=9223372036854775808',
    'municipality=other', 'status=other', 'select=*']) {
    assert.throws(() => parseSearchParams(new URLSearchParams(query)));
  }
});

test('approved facts are projected without conflating an interest period or exposing review fields', async () => {
  const legacy = { public_id: '1', title: '利子補給', application_status: '公募中',
    deadline: '利子計算期間 1/1～12/31', application_end_date: '2026-12-31', grant_max_yen: '50000000' };
  const approved = { public_id: '2', title: '<b>検証用</b>', application_end_date: '2026-12-10',
    application_start_date: '2026-12-01', grant_max_yen: '9007199254740993',
    official_url: 'https://example.test/official', fetched_at: '2026-07-01', admin_note: 'private',
    source_evidence: ['intake_kind', 'intake_end', 'intake_start', 'grant_max_yen'].map(ref).concat([
      ref('admin_note'), { ...ref('summary'), url: 'javascript:alert(1)' }, { ...ref('title'), url: 'https://user:pass@example.test' },
    ]) };
  const reader = fixtureReader([legacy, approved]);
  const unknown = await reader.detail('1', now);
  assert.equal(unknown.status, 'unconfirmed');
  assert.equal(unknown.statusVerified, false);
  assert.equal(unknown.applicationEnd, null);
  assert.equal(unknown.grantMaximumYen, null);
  const closed = await reader.detail('2', now);
  assert.equal(closed.statusVerified, true);
  assert.equal(closed.status, 'closed');
  assert.equal(closed.grantMaximumYen, '9007199254740993');
  assert.equal(closed.sourceRecency, 'stale');
  assert.equal(closed.title, '検証用');
  assert.equal(Object.hasOwn(closed, 'admin_note'), false);
  assert.deepEqual((await reader.evidence('2')).evidence.map(item => item.field),
    ['intake_kind', 'intake_end', 'intake_start', 'grant_max_yen']);
  assert.ok((await reader.evidence('2')).evidence.every(item => !Object.hasOwn(item, 'excerpt')));
  assert.deepEqual((await reader.search(search({ status: 'closed' }), now)).items.map(item => item.id), ['2']);
});

test('loopback HTTP enforces token, read-only methods, quota and sanitized upstream errors', async () => {
  const token = 'test-only-read-api-token-1234567890';
  let clock = now.getTime();
  const reader = {
    async search() { throw new Error('private backend detail'); },
    async detail() { return null; },
    async evidence() { return null; },
  };
  assert.throws(() => createSubsidyReadHandler({ reader, token: 'short' }));
  assert.throws(() => createReadApiClient('http://example.test', 'sb_publishable_fake'), /HTTPS/);
  assert.throws(() => createReadApiClient('http://127.0.0.1:55431', 'sb_secret_fake'), /privileged/);
  const server = createServer(createSubsidyReadHandler({ reader, token, now: () => clock, perMinute: 3 }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const get = (path, method = 'GET', authenticated = true) => fetch(
    `http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: authenticated ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(3000),
    },
  );
  try {
    assert.equal((await get('/v1/subsidies', 'GET', false)).status, 401);
    const denied = await get('/v1/subsidies', 'PATCH');
    assert.equal(denied.status, 405);
    assert.equal(denied.headers.get('allow'), 'GET, HEAD');
    const downstream = await get('/v1/subsidies');
    assert.equal(downstream.status, 503);
    assert.deepEqual(await downstream.json(), { error: { code: 'temporarily_unavailable' } });
    assert.equal((await get('/v1/changes')).status, 404);
    const limited = await get('/v1/subsidies/1');
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '60');
    clock += 60_000;
    const head = await get('/v1/subsidies/1', 'HEAD');
    assert.equal(head.status, 404);
    assert.equal(await head.text(), '');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
