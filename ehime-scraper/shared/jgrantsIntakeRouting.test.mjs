import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from 'cheerio';
import api from './jgrantsApi.js';
import normalize from './jgrantsNormalize.js';
import { checkOfficialJgrantsRegion } from './jgrantsOfficialRegion.mjs';
import supabase from './supabase.js';
import triage from './jgrantsTriage.js';
import { draftReviewState, isOutOfRegionDraft } from '../../ehime-hojo-app/src/adminReviewFilters.js';

const { upsertSubsidyBySource } = supabase;
const { comparePublishedJgrantsRound, jgrantsIntakeUrl } = triage;
const gxId = 'a0WfQ000003dVevUAE';
const preFeedId = 'a0WfQ000004MnxRUAS';
const source = (id, workflow) => ({
  source_type: 'jgrants', source_external_id: `${id}:${workflow}`,
  source_url: jgrantsIntakeUrl(id), official_url: jgrantsIntakeUrl(id), region_text: '全国',
});
const gx = {
  ...source(gxId, 'a0XfQ000008squfUAA'), title: 'GX地域共創補助金2026（令和8年度）',
  organization: '令和8年度 脱炭素電源地域貢献型投資促進事業',
  application_start_date: '2026-11-09', application_end_date: '2026-12-14',
  application_start_at: '2026-11-09T04:00:00Z', application_end_at: '2026-12-14T03:00:00Z',
};
const published = {
  ...gx, ...source(gxId, 'workflow-1'), title: 'GX地域共創補助金2026',
  id: 1963, crawl_status: 'published', is_active: true,
};
const preFeed = {
  ...source(preFeedId, 'a0XfQ00000AHlb3UAD'), title: '二次公募 コンビナート等再生Pre-FEED補助金',
  application_start_date: '2026-12-11', application_end_date: '2027-01-29',
  application_end_at: '2027-01-29T09:00:00Z',
};

function fakeDb(initial) {
  const records = structuredClone(initial);
  const inserts = [];
  return { records, inserts, client: { from(table) {
    assert.equal(table, 'subsidies', 'The classified records must not queue any published-data updates');
    const filters = [];
    let limit = Infinity;
    const query = {
      select: () => query,
      eq: (key, value) => { filters.push(row => row[key] === value); return query; },
      in: (key, values) => { filters.push(row => values.includes(row[key])); return query; },
      limit: max => { limit = max; return query; },
      order: () => query,
      then(resolve) {
        return Promise.resolve({ data: records.filter(row => filters.every(fn => fn(row))).slice(0, limit) }).then(resolve);
      },
      async insert([row]) {
        inserts.push(row);
        records.push({ ...row, id: 2000 + inserts.length });
        return {};
      },
    };
    return query;
  } } };
}

function documents({ list = '千葉県、川崎市、兵庫県、香川県、岡山県、山口県 計6地域', fail = false, fallback = false } = {}) {
  return async (url, pages) => {
    if (fail) throw new Error('offline');
    if (pages) return { url, body: new Map([
      [8, '「コンビナート等再生型」の GX 戦略地域・有望地域において事業を行う民間事業者'],
      [23, '令和８年 12 月 11 日（金）～令和９年 1 月 29 日（金）18 時まで'],
    ]) };
    if (url.includes('meti.go.jp')) {
      if (fallback) throw new Error('blocked');
      return { url, body: load(`<h3>（1）コンビナート等再生型</h3><p>${list}</p>`) };
    }
    if (url.includes('pref.kagawa.lg.jp')) {
      return { url, body: load(`<p>（1）コンビナート等再生型<br>有望地域：${list}</p>`) };
    }
    return { url, body: load(`<a href="./doc2/gx-prefeed2026_kobo_yoryo_2.pdf">公募要領【二次公募】</a>
      <a href="${jgrantsIntakeUrl(preFeedId)}">jGrants申請ページ</a>`) };
  };
}

async function verifyBoth(gxRow, preFeedRow, options) {
  const held = { ...preFeed, ...source('a0WfQ000004MkbNUAS', 'workflow-1'), id: 1976,
    crawl_status: 'draft', is_active: false, admin_note: '確認中' };
  const duplicate = { ...held, id: 1980, source_external_id: 'another:workflow-1', duplicate_of_id: 1963 };
  const existing = [published, held, duplicate];
  const { client, inserts, records } = fakeDb(existing);
  const gxResult = await upsertSubsidyBySource(client, gxRow, options);
  const preFeedResult = await upsertSubsidyBySource(client, preFeedRow, options);
  assert.equal(gxResult.triage.duplicateId, 1963);
  assert.deepEqual([inserts[0].crawl_status, inserts[0].is_active, draftReviewState(inserts[0])], ['draft', false, 'duplicates']);
  assert.equal(preFeedResult.outcome, 'archived');
  assert.deepEqual([inserts[1].crawl_status, inserts[1].is_active, isOutOfRegionDraft(inserts[1])], ['archived', false, true]);
  assert.match(inserts[1].admin_note, /愛媛県は含まれません.*\n公募要領.*\.pdf#page=8\n対象地域一覧: https:/s);
  for (const row of [gxRow, preFeedRow, held, duplicate]) {
    assert.equal((await upsertSubsidyBySource(client, row, options)).outcome, 'unchanged');
  }
  assert.equal(inserts.length, 2);
  assert.deepEqual(records.slice(0, 3), existing);
  return { gxResult, preFeedResult };
}

test('imports GX as a linked duplicate and Pre-FEED as a reversible exclusion; reimport changes nothing', () =>
  verifyBoth(gx, preFeed, { verifyRegion: row => checkOfficialJgrantsRegion(row, { read: documents({ fallback: true }) }) }));

test('does not link another period, a different explicit workflow, a follow-up or ambiguous published records', () => {
  for (const changed of [
    { application_end_at: '2026-12-14T14:00:00Z' },
    { application_end_date: '2026-12-15' },
    { source_external_id: `${gxId}:a0XfQ000008squfUAB` },
    { title: '【交付申請】GX地域共創補助金2026' },
  ]) {
    const incoming = changed.source_external_id ? gx : { ...gx, ...changed };
    const canonical = changed.source_external_id ? { ...published, ...changed } : published;
    assert.equal(comparePublishedJgrantsRound(incoming, [canonical]).state, 'hold');
  }
  assert.equal(comparePublishedJgrantsRound(gx, [published, { ...published, id: 2001 }]).state, 'hold');
});

test('an unrelated JGrants page with an identical title is not automatically linked', async () => {
  const { client, inserts } = fakeDb([{ ...published, title: gx.title }]);
  const unrelated = { ...gx, ...source('a0WfQ000004PHPxUAO', 'workflow-1') };
  const result = await upsertSubsidyBySource(client, unrelated);
  assert.equal(result.triage.state, 'hold');
  assert.equal(inserts[0].duplicate_of_id, undefined);
});

test('missing, incomplete or contrary official evidence leaves Pre-FEED on hold', async () => {
  for (const read of [
    documents({ fail: true }),
    documents({ list: '千葉県、川崎市 計6地域' }),
    documents({ list: '千葉県、愛媛県 計2地域' }),
  ]) {
    const { client, inserts } = fakeDb([]);
    await upsertSubsidyBySource(client, preFeed, { verifyRegion: row => checkOfficialJgrantsRegion(row, { read }) });
    assert.deepEqual([inserts[0].crawl_status, inserts[0].is_active, draftReviewState(inserts[0])], ['draft', false, 'held']);
  }
  const read = async () => assert.fail('wrong round must not fetch documents');
  assert.equal((await checkOfficialJgrantsRegion({ ...preFeed, application_end_date: '2027-02-05' }, { read })).state, 'hold');
  assert.equal(await checkOfficialJgrantsRegion({ ...preFeed, ...source('a0WfQ000004MkbNUAS', 'workflow-1') }, { read }), null);
});

test('live JGrants inputs and official documents with an in-memory database', {
  skip: process.env.JGRANTS_ROUTING_LIVE !== '1',
}, async t => {
  const [gxRows, preFeedRows] = await Promise.all([gxId, preFeedId].map(async id =>
    normalize.normalizeJgrantsDetailToRows(await api.fetchDetailV2(id), { id })));
  assert.equal(gxRows.length, 1);
  assert.equal(preFeedRows.length, 1);
  const result = await verifyBoth(gxRows[0], preFeedRows[0]);
  t.diagnostic(`GX: duplicate -> ${result.gxResult.triage.duplicateId}; Pre-FEED: ${result.preFeedResult.outcome}\n${result.preFeedResult.triage.reason}`);
});
