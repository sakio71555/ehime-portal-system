import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { getApplicationStatus } from '../src/portalHelpers.js';
import { buildDisplaySubsidy } from '../src/utils/subsidyDetailFormatter.js';
import { createPublicDeliveryHandler } from './serve-public-delivery.mjs';
import { buildPublicArtifacts } from './generate-sitemap.mjs';
import inbox from '../../ehime-scraper/shared/reviewInbox.js';

const now = new Date('2026-12-11T03:00:00Z');
test('application states remain distinct and do not infer deadlines from interest calculations', () => {
  const valid = { application_start_date: '2026-12-01', application_end_date: '2026-12-31' };
  assert.equal(getApplicationStatus(valid, now), '公募中');
  assert.equal(getApplicationStatus({ ...valid, application_period_text: '受付終了日：12月31日' }, now), '公募中');
  assert.equal(getApplicationStatus({ ...valid, application_status: '受付終了' }, now), '受付終了');
  assert.equal(getApplicationStatus({ ...valid, application_period_text: '利子の計算期間：1月1日〜12月31日' }, now), '要確認');
  assert.equal(getApplicationStatus({ application_period_text: '12月31日まで' }, now), '要確認');
  assert.equal(getApplicationStatus({ ...valid, application_start_date: '2027-01-01' }, now), '要確認');
  assert.equal(getApplicationStatus({ ...valid, application_start_date: '2026-12-28' }, now), '予告');
  assert.equal(getApplicationStatus({ ...valid, application_end_date: '2026-12-11' }, now), '公募中');
  assert.equal(getApplicationStatus(valid, new Date('2026-12-31T15:00:00Z')), '受付終了');
  assert.equal(getApplicationStatus({ application_status: '公募中', application_period_text: '随時受付' }, now), '公募中');
  const detail = buildDisplaySubsidy({ subsidy: { title: '既存借入者向け', application_status: '受付終了', amount_text: '対象利子額' } });
  assert.equal(detail.status, '受付終了');
  assert.equal(detail.amountMain, '対象利子額');
});

test('live sitemap, built route map and HTTP routing use the same public rows', async () => {
  const rows = new Map([
    ['portal_subsidies', [{ id: 1108, title: '公開中の詳細', crawl_status: 'published', is_active: true, duplicate_of_id: null }]],
    ['portal_columns', [
      { slug: 'adobe-creative-cloud-pro-hojokin-designer' },
      { slug: 'corrected', content: '<p>資料照合日：2026-12-12</p>' },
      { slug: 'old', content: '<p>締切：2026-12-12</p>' },
    ]],
    ['portal_expert_articles', []],
  ]);
  let databaseUnavailable = false;
  const db = { from(table) {
    assert.ok(rows.has(table));
    const items = rows.get(table);
    let id;
    const query = {
      select() { return this; }, not() { return this; }, neq() { return this; }, order() { return this; }, is() { return this; },
      eq(key, value) { if (key === 'id') id = value; return this; },
      async range(from, to) { return { data: items.slice(from, to + 1) }; },
      async maybeSingle() { return databaseUnavailable ? { error: 'unavailable' } : { data: items.find(item => String(item.id) === id) }; },
    };
    return query;
  } };
  const { xml, routeMap } = await buildPublicArtifacts(db);
  assert.match(xml, /\/column\/corrected<\/loc>\s*<lastmod>2026-12-12<\/lastmod>/);
  assert.doesNotMatch(xml, /\/column\/old<\/loc>\s*<lastmod>/);
  assert.equal((xml.match(/<loc>[^<]*\/subsidy\/1108<\/loc>/g) || []).length, 1);
  assert.equal((xml.match(/<loc>[^<]*\/column\/adobe-creative-cloud-pro-hojokin-designer<\/loc>/g) || []).length, 1);
  assert.match(routeMap, /\/subsidy\/1108 1;/);
  const server = createServer(createPublicDeliveryHandler({ client: db, serveIndex: () => '<html>portal</html>' }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const root = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(root + '/sitemap.xml')).status, 200);
    assert.equal(await (await fetch(root + '/subsidy/1108')).text(), '<html>portal</html>');
    const legacy = await fetch(root + '/subsidy/1108/?ref=fixture', { redirect: 'manual' });
    assert.equal(legacy.status, 301);
    assert.equal(legacy.headers.get('location'), '/subsidy/1108?ref=fixture');
    assert.equal((await fetch(root + '/subsidy/999', { method: 'HEAD' })).status, 404);
    assert.equal((await fetch(root + '/subsidy/999/', { redirect: 'manual' })).status, 404);
    databaseUnavailable = true;
    assert.equal((await fetch(root + '/subsidy/1108')).status, 503);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('J Grants reimport preserves published rows and manual edits and queues only material changes', async () => {
  const history = [];
  const existing = { id: 1, title: '手修正済み', amount_text: '100万円', crawl_status: 'published', is_active: true };
  const importRow = { title: '手修正済み', source_type: 'jgrants', source_external_id: 'round-1',
    source_url: 'https://example.test/program', amount_text: '200万円', crawl_status: 'draft', is_active: false };
  const before = structuredClone(existing);
  const client = { from(table) {
    const query = { select() { return this; }, eq() { return this; }, order() { return this; },
      limit() { return table === 'subsidies' ? Promise.resolve({ data: [existing] }) : this; },
      async maybeSingle() { return { data: history.at(-1) }; },
      async insert(row) { assert.equal(table, 'subsidy_review_inbox'); history.push(row); return {}; },
    };
    return query;
  } };
  const { upsertSubsidyBySource } = (await import('../../ehime-scraper/shared/supabase.js')).default;
  assert.equal(await upsertSubsidyBySource(client, importRow), 'review_pending');
  assert.deepEqual(history[0].candidate.amount_text, '200万円');
  assert.equal(Object.hasOwn(history[0].candidate, 'crawl_status'), false);
  assert.equal(await upsertSubsidyBySource(client, importRow), 'unchanged');
  assert.deepEqual(existing, before);
  assert.equal(history.length, 1);
});

test('official document changes preserve before and after evidence; identical captures do not add work', async () => {
  const history = [];
  const client = { from() { return {
    select() { return this; }, eq() { return this; }, order() { return this; }, limit() { return this; },
    async maybeSingle() { return { data: history.at(-1) }; },
    async insert(row) { history.push(row); return {}; },
  }; } };
  const source = { subsidyId: 1, sourceUrl: 'https://example.test/guideline.pdf', kindLabel: 'PDF' };
  assert.equal(await inbox.observeOfficialDocument(client, { ...source, text: '対象者\n上限 １００万円' }), 'baseline');
  assert.equal(await inbox.observeOfficialDocument(client, { ...source, text: '対象者\r\n上限 100万円' }), 'unchanged');
  assert.equal(await inbox.observeOfficialDocument(client, { ...source, text: '対象者\n上限 150万円' }), 'review_pending');
  assert.deepEqual(history[1].previous.excerpts, ['上限 100万円']);
  assert.deepEqual(history[1].candidate.excerpts, ['上限 150万円']);
  assert.equal(await inbox.observeOfficialDocument(client, { ...source, text: '' }), 'unreadable');
  assert.equal(history.length, 2);
  assert.equal(await inbox.observeOfficialDocument(client, { ...source, text: '', fileSha256: 'f'.repeat(64) }), 'review_pending');
  assert.equal(history[2].candidate.textUnreadable, true);
});

test('a reviewed official origin queues only a bounded set of same-origin guidelines', () => {
  const root = 'https://www.town.matsuno.ehime.jp/info/';
  const links = [
    { url: 'https://external.example/guide.pdf', text: '募集要項' },
    { url: 'form.pdf', text: '申請書' },
    { url: 'guideline.pdf#page=2', text: '交付要綱' },
    { url: 'guideline.pdf', text: '交付要綱' },
    { url: 'next.pdf', text: '実施要領' },
  ];
  assert.deepEqual(inbox.selectGuidelines(root, links, new Set()), []);
  assert.deepEqual(inbox.selectGuidelines(root, links, new Set(['www.town.matsuno.ehime.jp']), 1),
    [root + 'guideline.pdf']);
});
