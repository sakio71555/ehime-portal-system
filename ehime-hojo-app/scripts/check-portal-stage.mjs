import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { createPublicDeliveryHandler } from './serve-public-delivery.mjs';
import importer from '../../ehime-scraper/shared/supabase.js';
import inbox from '../../ehime-scraper/shared/reviewInbox.js';
import { verifyAdministrator } from '../supabase/functions/_shared/adminAuth.ts';

const [stage, ...options] = process.argv.slice(2);
assert.match(stage || '', /^\/(?:private\/)?tmp\/ehime-phase3-stage\.[a-zA-Z0-9]+$/);
assert.ok(options.every(option => ['--setup', '--api', '--mcp'].includes(option)));
const config = await readFile(join(stage, 'supabase/config.toml'), 'utf8');
assert.match(config, /^project_id = "ehime-phase3-stage\.[a-zA-Z0-9]+"$/m);
assert.equal(config.match(/^project_id = "(.+)"$/m)?.[1], basename(stage));

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 30000, ...options });
  if (result.status !== 0) throw new Error(`${command} ${args[0]} failed: ${result.stderr || result.error?.message || 'unknown'}`);
  return result.stdout.trim();
}

const status = JSON.parse(run('supabase', ['status', '-o', 'json', '--workdir', stage]));
const origin = new URL(status.API_URL);
const db = new URL(status.DB_URL);
assert.equal(origin.origin, 'http://127.0.0.1:55431');
assert.equal(db.host, '127.0.0.1:55432');
assert.equal(db.pathname, '/postgres');
const client = key => createClient(origin.href, key, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: randomUUID() },
});
const anon = client(status.ANON_KEY);
const service = client(status.SERVICE_ROLE_KEY);
const use = async promise => {
  const { data, error } = await promise;
  if (error) throw new Error(error.message);
  return data;
};
const psql = sql => run('psql', ['-X', '-v', 'ON_ERROR_STOP=1'], {
  input: sql,
  env: { PATH: process.env.PATH, HOME: process.env.HOME, PGHOST: db.hostname, PGPORT: db.port,
    PGDATABASE: 'postgres', PGUSER: decodeURIComponent(db.username), PGPASSWORD: decodeURIComponent(db.password) },
});

if (options.includes('--setup')) {
  const sql = await readFile(new URL('./fixtures/portal-base-schema.sql', import.meta.url), 'utf8');
  const names = [
    '202605131906_add_experts_is_active.sql', '202605140900_enable_rls_and_explicit_grants.sql',
    '20260524_create_expert_articles.sql', '20260715111719_add_quality_review_to_columns.sql',
    '20261211025232_portal_public_projection.sql', '20261211025233_portal_admin_boundary.sql',
    '20261211025240_subsidy_core_ledger.sql',
    '20261211050246_core_eligible_expenses.sql',
    '20261211054937_expose_approved_loan_terms.sql',
  ];
  const migrations = [];
  for (const name of names) migrations.push(await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8'));
  psql(['begin;', sql, ...migrations, "notify pgrst, 'reload schema';", 'commit;'].join('\n'));
  console.log('PASS: repository migrations loaded on the isolated legacy schema');
}

const adminEmail = `${randomUUID()}@example.com`;
const staffEmail = `${randomUUID()}@example.com`;
const password = randomBytes(24).toString('base64url');
await use(service.auth.admin.createUser({ email: adminEmail, password, email_confirm: true, app_metadata: { portal_role: 'admin' } }));
await use(service.auth.admin.createUser({ email: staffEmail, password, email_confirm: true, user_metadata: { portal_role: 'admin' } }));
const admin = client(status.ANON_KEY);
const staff = client(status.ANON_KEY);
const adminLogin = await use(admin.auth.signInWithPassword({ email: adminEmail, password }));
const staffLogin = await use(staff.auth.signInWithPassword({ email: staffEmail, password }));
globalThis.Deno = { env: { get: name => ({ SUPABASE_URL: origin.href, SUPABASE_ANON_KEY: status.ANON_KEY })[name] } };
const authorize = token => verifyAdministrator(new Request(origin, {
  headers: token ? { Authorization: `Bearer ${token}` } : {},
}));
assert.equal(await authorize(adminLogin.session.access_token), true);
assert.equal(await authorize(staffLogin.session.access_token), false);
assert.equal(await authorize(), false);
delete globalThis.Deno;

const sourceId = randomUUID();
const sourceUrl = `https://example.test/official/${sourceId}`;
const row = await use(service.from('subsidies').insert({
  title: '検証用：今治市の創業支援', organization: '今治市', municipality: '今治市', region_text: '今治市',
  official_url: sourceUrl, source_url: sourceUrl, source_type: 'jgrants', source_external_id: sourceId,
  amount_text: '100万円', amount_max_yen: 1000000, crawl_status: 'draft', is_active: false,
  application_status: '公募中', application_start_date: '2026-12-01', application_end_date: '2026-12-31',
  fetched_at: '2026-12-11T00:00:00Z', admin_note: 'internal-fixture',
}).select('id').single());
const columnId = Number(`9${Date.now()}`);
await use(service.from('columns').insert({
  id: columnId, title: '検証用の公開コラム', slug: 'fixture-' + columnId,
  is_published: true, quality_review: { hidden: true },
}));
assert.equal((await use(anon.from('portal_columns').select('id').eq('id', columnId))).length, 1);
assert.ok((await anon.from('columns').select('quality_review').eq('id', columnId)).error);
assert.ok((await anon.from('portal_columns').select('quality_review').eq('id', columnId)).error);
assert.equal((await use(staff.from('columns').select('quality_review').eq('id', columnId))).length, 0);
assert.equal((await use(staff.from('subsidies').update({ is_active: true }).eq('id', row.id).select('id'))).length, 0);
assert.deepEqual((await use(admin.from('columns').select('quality_review').eq('id', columnId).single())).quality_review, { hidden: true });
console.log('PASS: actual Auth tokens, anonymous projection, staff denied, admin allowed');

let now = Date.now();
const upstream = createServer(createPublicDeliveryHandler({ client: anon, serveIndex: () => '<html>fixture</html>', now: () => now }));
upstream.listen(0, '127.0.0.1');
await once(upstream, 'listening');
const folder = await mkdtemp(join(tmpdir(), 'ehime-stage-nginx-'));
const name = 'ehime-stage-nginx-' + randomUUID().slice(0, 8);
try {
  const fragment = (await readFile(new URL('../deploy/portal-public-delivery.nginx.conf', import.meta.url), 'utf8'))
    .replaceAll('127.0.0.1:3180', `host.docker.internal:${upstream.address().port}`);
  await writeFile(join(folder, 'default.conf'), `server { listen 80;\n${fragment}\n}`);
  run('docker', ['run', '--rm', '-d', '--name', name, '-p', '127.0.0.1:55481:80',
    '--mount', `type=bind,src=${folder}/default.conf,dst=/etc/nginx/conf.d/default.conf,readonly`,
    'nginx:alpine']);
  const web = 'http://127.0.0.1:55481';
  const route = `/subsidy/${row.id}`;
  const get = path => fetch(web + path, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
  for (let retry = 0; retry < 25; retry++) {
    try { await get(route); break; } catch (error) {
      if (retry === 24) throw error;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  }
  const listed = async () => {
    const sitemap = await get('/sitemap.xml');
    assert.equal(sitemap.status, 200);
    return (await sitemap.text()).includes(`${route}</loc>`);
  };
  assert.equal((await get(route)).status, 404);
  assert.equal(await listed(), false);
  const publish = async enabled => {
    await use(admin.from('subsidies').update({ crawl_status: enabled ? 'published' : 'draft', is_active: enabled })
      .eq('id', row.id).select('id').single());
    now += 61_000;
  };
  await publish(true);
  assert.equal((await get(route)).status, 200);
  const redirected = await get(route + '/?source=fixture');
  assert.equal(redirected.status, 301);
  assert.equal(new URL(redirected.headers.get('location'), web).pathname, route);
  assert.equal(await listed(), true);
  await publish(false);
  assert.equal((await get(route)).status, 404);
  assert.equal(await listed(), false);
  await publish(true);
  console.log('PASS: real Nginx proxy, live PostgREST view, 200/301/404 and sitemap across publish/unpublish');

  const original = await use(admin.from('subsidies').select('*').eq('id', row.id).single());
  const imported = { ...original, amount_max_yen: 2000000, amount_text: '200万円', crawl_status: 'draft', is_active: false };
  assert.equal(await importer.upsertSubsidyBySource(service, imported), 'review_pending');
  assert.equal(await importer.upsertSubsidyBySource(service, imported), 'unchanged');
  assert.deepEqual(await use(admin.from('subsidies').select('*').eq('id', row.id).single()), original);
  const check = c => c.from('subsidy_review_inbox').select('id,previous,candidate').eq('subsidy_id', row.id);
  assert.ok((await check(anon)).error);
  assert.equal((await use(check(staff))).length, 0);
  const [diff] = await use(check(admin));
  assert.equal(diff.previous.amount_max_yen, 1000000);
  assert.equal(diff.candidate.amount_max_yen, 2000000);
  assert.equal((await use(check(admin))).length, 1);
  await use(admin.from('subsidy_review_inbox').update({ reviewed_at: new Date().toISOString() }).eq('id', diff.id).select('id').single());
  const source = { subsidyId: row.id, sourceUrl: sourceUrl + '/grant.pdf', kindLabel: 'PDF' };
  assert.equal(await inbox.observeOfficialDocument(service, { ...source, text: '交付上限100万円' }), 'baseline');
  assert.equal(await inbox.observeOfficialDocument(service, { ...source, text: '交付上限120万円' }), 'review_pending');
  assert.equal(await inbox.observeOfficialDocument(service, { ...source, text: '交付上限120万円' }), 'unchanged');
  assert.equal((await get(route)).status, 200);
  assert.equal(await listed(), true);
  console.log('PASS: J Grants and official-document diffs, no overwrite or duplicate, admin-only acknowledgement');

  if (options.includes('--api') || options.includes('--mcp')) {
    const { createReadApiClient, createSubsidyReadHandler } = await import('./serve-subsidy-read-api.mjs');
    const { createPublicSubsidyReader } = await import('../server/public-subsidy-reader.mjs');
    assert.throws(() => createReadApiClient(origin.href, status.SERVICE_ROLE_KEY), /privileged/);
    const token = randomBytes(32).toString('hex');
    const api = createServer(createSubsidyReadHandler({
      token, reader: createPublicSubsidyReader(createReadApiClient(origin.href, status.ANON_KEY)),
    }));
    api.listen(0, '127.0.0.1');
    await once(api, 'listening');
    const query = (path, init = {}, authorized = true) => fetch(
      `http://127.0.0.1:${api.address().port}${path}`,
      { ...init, headers: authorized ? { Authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(10000) },
    );
    const endpoint = `/v1/subsidies/${row.id}`;
    try {
      assert.equal((await query(endpoint, {}, false)).status, 401);
      assert.equal((await query(endpoint, { method: 'POST' })).status, 405);
      assert.equal((await query('/v1/subsidies?select=*')).status, 400);
      const list = await (await query('/v1/subsidies?' + new URLSearchParams({ q: '今治市の創業支援', municipality: '今治市' }))).json();
      assert.ok(list.data.some(item => item.id === String(row.id)));
      assert.equal((await query(endpoint, { method: 'HEAD' })).status, 200);
      const { data: legacy } = await (await query(endpoint)).json();
      assert.equal(legacy.id, String(row.id));
      assert.equal(legacy.grantMaximumYen, null);
      assert.equal(legacy.applicationEnd, null);
      assert.equal(legacy.status, 'unconfirmed');
      assert.equal(legacy.statusVerified, false);
      assert.equal(Object.hasOwn(legacy, 'admin_note'), false);
      assert.deepEqual((await (await query(endpoint + '/evidence')).json()).data.evidence, []);

      assert.match(sourceId, /^[a-f\d-]+$/);
      assert.match(String(row.id), /^\d+$/);
      const reviewer = adminLogin.user.id;
      assert.match(reviewer, /^[a-f\d-]+$/);
      psql(`
        insert into subsidy_core.program (jurisdiction_code,organization,program_key,name)
          values ('38202','今治市','${sourceId}','創業支援');
        insert into subsidy_core.round (program_id,legacy_id,fiscal_year,round_key)
          select id,${row.id},2026,'pilot' from subsidy_core.program where program_key='${sourceId}';
        select subsidy_core.release(subsidy_core.stage_candidate(
          (select id from subsidy_core.round where legacy_id=${row.id}),
          '{"title":"創業支援・確認済み","grant_max_yen":1500000}',
          '[{"url":"https://example.test/guideline.pdf","field":"title","kind":"guideline","locator":"表題","excerpt":"internal excerpt","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","fetched_at":"2026-12-11T03:00:00Z"},
            {"url":"https://example.test/guideline.pdf","field":"grant_max_yen","kind":"guideline","locator":"第5条","excerpt":"150万円","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","fetched_at":"2026-12-11T03:00:00Z"}]'
        ), '${reviewer}', '検証用の承認');
      `);
      const { data: approved } = await (await query(endpoint)).json();
      assert.equal(approved.grantMaximumYen, '1500000');
      const refs = (await (await query(endpoint + '/evidence')).json()).data.evidence;
      assert.deepEqual(refs.map(({ field }) => field), ['grant_max_yen', 'title']);
      assert.equal(Object.hasOwn(refs[0], 'excerpt'), false);
      await publish(false);
      const hidden = await query(endpoint);
      const missing = await query('/v1/subsidies/9223372036854775807');
      assert.equal(hidden.status, 404);
      assert.equal(missing.status, 404);
      assert.deepEqual(await hidden.json(), await missing.json());
      assert.equal((await query(endpoint + '/evidence')).status, 404);
      await publish(true);
      console.log('PASS: read-only REST API on real PostgREST, approved evidence, no privileged key or hidden data');

      if (options.includes('--mcp')) {
        const { setupStdioClient } = await import('./fixtures/portal-mcp-client.mjs');
        const { client, transport } = setupStdioClient(`http://127.0.0.1:${api.address().port}`, token);
        const call = (name, args) => client.callTool({ name, arguments: args }, { timeout: 12000 });
        try {
          await client.connect(transport, { timeout: 12000 });
          const { tools } = await client.listTools();
          assert.deepEqual(tools.map(tool => tool.name).sort(), ['get_source_evidence', 'get_subsidy_details', 'search_subsidies']);
          const id = String(row.id);
          const search = await call('search_subsidies', { q: '創業支援・確認済み', municipality: '今治市' });
          assert.ok(search.structuredContent?.data.some(item => item.id === id));
          const details = await call('get_subsidy_details', { id });
          assert.equal(details.structuredContent?.data.grantMaximumYen, '1500000');
          assert.equal(details.structuredContent?.data.status, 'unconfirmed');
          assert.equal(details.structuredContent?.data.applicationEnd, null);
          const evidence = await call('get_source_evidence', { id });
          assert.deepEqual(evidence.structuredContent?.data.evidence.map(({ field }) => field), ['grant_max_yen', 'title']);
          assert.ok(evidence.structuredContent.data.evidence.every(ref => !Object.hasOwn(ref, 'excerpt')));
          await publish(false);
          for (const name of ['get_subsidy_details', 'get_source_evidence']) {
            const hiddenResult = await call(name, { id });
            const absentResult = await call(name, { id: '9223372036854775807' });
            assert.equal(hiddenResult.isError, true);
            assert.deepEqual(hiddenResult, absentResult);
            assert.equal(JSON.parse(hiddenResult.content[0].text).error.code, 'not_found');
          }
          const noLongerListed = await call('search_subsidies', { q: '創業支援・確認済み', municipality: '今治市' });
          assert.deepEqual(noLongerListed.structuredContent?.data, []);
          console.log('PASS: local MCP client -> stdio -> REST -> real PostgREST (search, details, approved evidence, unpublish)');
        } finally {
          await client.close();
          await transport.close();
        }
      }
    } finally {
      await new Promise(resolve => api.close(resolve));
    }
  }
} finally {
  spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore', timeout: 15000 });
  await new Promise(resolve => upstream.close(resolve));
  await rm(folder, { recursive: true, force: true });
}
