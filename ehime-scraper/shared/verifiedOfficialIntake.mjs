import disposition from './jgrantsDisposition.js';
import { officialPublicationCheck, verifiedRound } from './shoryokukaOfficial.mjs';

const { planJgrantsDisposition } = disposition;
const compact = value => String(value ?? '').normalize('NFKC').replace(/\s/g, '');

function sameOfficialDocument(value, expected) {
  try {
    const url = new URL(value);
    const official = new URL(expected);
    return url.origin === official.origin && url.pathname === official.pathname;
  } catch {
    return false;
  }
}

function matchingRecord(item, row, adapter) {
  if (item.source_external_id === row.source_external_id) return true;
  const documents = [row.official_url, row.source_url].filter(url => url.endsWith('.pdf'));
  const sameWindow = item.application_end_date === row.application_end_date || item.application_start_date === row.application_start_date;
  if (documents.some(url => sameOfficialDocument(item.official_url, url) || sameOfficialDocument(item.source_url, url)) ||
      (sameOfficialDocument(item.official_url, row.official_url) &&
        (sameWindow || (!item.application_end_date && !item.application_start_date)))) return true;
  const title = compact(item.title);
  const family = (adapter?.searchTitle || '省力化%補助').split('%').every(part => title.includes(compact(part)));
  const round = row.title.match(/第(\d+)回/)?.[1];
  return family && (
    title === compact(row.title) || (round && new RegExp(`(?:第?${round}[回次])`).test(title)) ||
    sameWindow
  );
}

export async function runVerifiedOfficialIntake(client, {
  enabled = false, dryRun = true, adapter, verify = adapter?.verify || officialPublicationCheck, clock = Date.now,
} = {}) {
  const row = adapter?.row || verifiedRound;
  if (!enabled) return { state: 'disabled' };
  if (Date.parse(row.application_end_at) <= clock()) return { state: 'closed' };

  let check;
  try {
    check = await verify(row);
  } catch (error) {
    return { state: 'hold', reasons: [error.message || '公式日程・公募要領を照合できませんでした。'] };
  }
  const decision = planJgrantsDisposition(row, { officialCheck: check, now: clock() });
  if (decision.action !== 'publish') return { state: 'hold', reasons: decision.reasons };
  if (!client) return { state: 'hold', reasons: ['既存ページとの重複を確認できません。'] };

  const documents = [row.official_url, row.source_url].filter(url => url.endsWith('.pdf'))
    .map(url => new URL(url).pathname.split('/').at(-1));
  const pdfFilters = documents.flatMap(file => [`official_url.ilike.%${file}%`, `source_url.ilike.%${file}%`]);
  const { data, error } = await client.from('subsidies')
    .select('id,title,source_external_id,source_url,official_url,application_start_date,application_end_date')
    .or([`source_external_id.eq.${row.source_external_id}`, `title.ilike.%${adapter?.searchTitle || '省力化%補助'}%`,
      `official_url.eq.${row.official_url}`, ...pdfFilters].join(','))
    .limit(200);
  if (error || !Array.isArray(data) || data.length >= 200) {
    return { state: 'hold', reasons: ['既存ページとの重複照合を完了できません。'] };
  }
  const existing = data.find(item => matchingRecord(item, row, adapter));
  if (existing) return { state: 'duplicate', id: existing.id };
  if (Date.parse(check.deadlineAt) <= clock()) return { state: 'closed' };
  if (dryRun) return { state: 'would_publish' };

  const endTime = check.deadlineAt.match(/T(\d{2}:\d{2}):\d{2}\+09:00$/)?.[1];
  if (!endTime) return { state: 'hold', reasons: ['日本時間の申請締切を確定できません。'] };
  const deadline = `${row.application_end_date} ${endTime}（日本時間）`;
  const { data: created, error: failure } = await client.from('subsidies').insert({
    title: row.title, organization: adapter?.organization || '独立行政法人 中小企業基盤整備機構',
    region: adapter?.municipality || '全国', prefecture: adapter?.prefecture || '全国',
    ...(adapter?.municipality ? { municipality: adapter.municipality } : {}), region_text: row.region_text,
    application_status: row.application_status, application_start_date: row.application_start_date,
    application_end_date: row.application_end_date, application_end_at: check.deadlineAt,
    application_period_text: `${row.application_start_date} 〜 ${deadline}`,
    deadline,
    summary: `${adapter?.description || '中小企業等の設備導入・システム構築による省力化投資を支援します。'} 申請締切：${deadline}。要件・特例の詳細は公式公募要領を確認してください。`,
    official_url: row.official_url, source_url: row.source_url,
    source_type: 'official', source_external_id: row.source_external_id,
    amount_text: row.amount_text, amount_max_yen: adapter?.amountMax ?? 80_000_000, subsidy_rate_text: row.subsidy_rate_text,
    target_entities_arr: row.target_entities_arr, target_expenses_arr: row.target_expenses_arr,
    crawl_status: 'published', is_active: true, fetched_at: check.verifiedAt, imported_at: new Date(clock()).toISOString(),
    source_payload: { release: { mode: 'auto_verified_intake', verified_at: check.verifiedAt,
      evidence: Object.entries(check.fields).map(([field, value]) => ({ ...value, field })) } },
  }).select('id').single();
  if (failure?.code === '23505') return { state: 'duplicate' };
  if (failure || !created?.id) throw new Error('公式照合済みの制度を登録できませんでした。');
  return { state: 'published', id: created.id };
}
