import { createHash } from 'node:crypto';
import { loadBuffer } from 'cheerio';
import { PDFParse } from 'pdf-parse';
import disposition from './jgrantsDisposition.js';

const { draftFingerprint } = disposition;
const compact = value => String(value ?? '').normalize('NFKC').replace(/[\s\u200b]/g, '');
const schedule = 'https://shoryokuka.smrj.go.jp/ippan/schedule/';
const guide = 'https://shoryokuka.smrj.go.jp/assets/pdf/application_guidelines_ippan_09.pdf';
const region = '日本国内に本社と補助事業の実施場所を有すること（愛媛県を含む）';
const title = '中小企業省力化投資補助金（一般型・第9回）';
const rate = '中小企業1/2（特例2/3）、小規模事業者等2/3';
const eligibility = ['国内で事業を営む中小企業等（公募要領の要件を満たす者）'];
const expenses = ['機械装置・システム構築費（必須）', '運搬費', '技術導入費', '知的財産権等関連経費', '外注費', '専門家経費', 'クラウドサービス利用費'];

export const verifiedRound = Object.freeze({
  id: 'shoryokuka-ippan-9', title, source_type: 'jgrants',
  source_external_id: 'smrj-shoryokuka-ippan-9', source_url: schedule, official_url: guide,
  crawl_status: 'draft', is_active: false, region_text: region,
  application_status: '公募中', application_start_date: '2026-12-01',
  application_end_date: '2026-12-24', application_end_at: '2026-12-24T17:00:00+09:00',
  target_entities_arr: Object.freeze(eligibility), target_expenses_arr: Object.freeze(expenses),
  amount_text: '最大8,000万円（従業員101人以上、特例で1億円）', subsidy_rate_text: rate,
});

export async function boundedBody(response, limit) {
  if (!response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new Error('資料サイズの上限を超えました。');
  }
  const reader = response.body.getReader();
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error('資料サイズの上限を超えました。');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

export async function parsePdfText(body, pages) {
  const pdf = new PDFParse({ data: new Uint8Array(body) });
  try {
    const result = await pdf.getText({ partial: pages });
    return new Map(result.pages.map(page => [page.num, page.text]));
  } finally {
    await pdf.destroy();
  }
}

export async function readOfficialIntakeDocument(url, pages, request = fetch, parser = parsePdfText) {
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(12_000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`資料を取得できませんでした（HTTP ${response.status}）。`);
  }
  const buffer = await boundedBody(response, pages ? 8_000_000 : 2_000_000);
  if (pages && buffer.subarray(0, 5).toString() !== '%PDF-') throw new Error('指定した公式資料がPDFではありません。');
  return {
    url, fetchedAt: new Date().toISOString(), sha256: createHash('sha256').update(buffer).digest('hex'),
    body: pages ? await parser(buffer, pages) : loadBuffer(buffer),
  };
}

export const proof = ({ url, sha256, fetchedAt }, locator, text, value) =>
  ({ url, sha256, fetchedAt, locator, excerpt: text.replace(/\s+/g, ' ').trim().slice(0, 450), value });
const isoDate = match => [match[1], match[2].padStart(2, '0'), match[3].padStart(2, '0')].join('-');

export async function officialPublicationCheck(row, { request = fetch, parser = parsePdfText, now = Date.now() } = {}) {
  const [calendar, pdf] = await Promise.all([readOfficialIntakeDocument(schedule, null, request, parser), readOfficialIntakeDocument(guide, [1, 8, 14], request, parser)]);
  const $ = calendar.body;
  const round = $('.schedule-table--lv4').filter((_, node) => compact($(node).children('dt').text()) === '第9回');
  const columns = round.children('dd').map((_, node) => compact($(node).text())).get();
  const begin = columns[1]?.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日/);
  const end = columns[2]?.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日(?:\([^)]+\))?(\d{1,2}):(\d{2})$/);
  const p1 = compact(pdf.body.get(1)), p8 = compact(pdf.body.get(8)), p14 = compact(pdf.body.get(14));
  const scope = p14.match(/日本国内で事業を営み、かつ日本国内に本社及び補助事業の実施場所を有する中小企業等/);
  const amount = p8.match(/101人以上([\d,]+)万円\((\d+)億円\).*?カッコ内は特例適用時の上限/);
  const rates = p8.match(/中小企業1\/2\(2\/3\)※1小規模企業者・小規模事業者再生事業者※22\/3/);
  const costs = p8.match(/(?:⑤|5)対象経費(.+?)\(2\)特例措置/);
  if (round.length !== 1 || !begin || !end || isoDate(begin) !== row.application_start_date ||
      !/中小企業省力化投資補助事業\(一般型\)公募要領\(第9回公募\)/.test(p1)
      || !scope || !amount || !rates || !costs || !expenses.every(item => costs[1].includes(compact(item)))) {
    throw new Error('公式の第9回の日程・対象・金額・経費の記載を照合できませんでした。');
  }
  const endDate = isoDate(end);
  return {
    outcome: 'verified', intake: 'new_application', appliesToEhime: true, fingerprint: draftFingerprint(row),
    verifiedAt: new Date(now).toISOString(), deadlineAt: `${endDate}T${end[4].padStart(2, '0')}:${end[5]}:00+09:00`,
    fields: {
      title: proof(pdf, '公募要領PDF 1ページ・制度名と公募回', pdf.body.get(1).split('\n').slice(0, 3).join(' '), title),
      region_text: proof(pdf, '公募要領PDF 14ページ・補助対象者', scope[0], region),
      target_entities_arr: proof(pdf, '公募要領PDF 14ページ・補助対象者', scope[0], eligibility),
      target_expenses_arr: proof(pdf, '公募要領PDF 8ページ・対象経費', costs[1], expenses),
      application_end_date: proof(calendar, '公式スケジュール・第9回 申請受付締切', columns[2], endDate),
      amount_text: proof(pdf, '公募要領PDF 8ページ・補助上限額', amount[0], `最大${amount[1]}万円（従業員101人以上、特例で${amount[2]}億円）`),
      subsidy_rate_text: proof(pdf, '公募要領PDF 8ページ・補助率', rates[0], rate),
    },
  };
}
