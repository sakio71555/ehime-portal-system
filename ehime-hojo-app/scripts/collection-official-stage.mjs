import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { collectionReviewCases } from './fixtures/collection-review.mjs';

const require = createRequire(new URL('../../ehime-scraper/package.json', import.meta.url));
const urls = {
  imabari: 'https://www.city.imabari.ehime.jp/sangyou/startup/',
  imabariPdf: 'https://www.city.imabari.ehime.jp/sangyou/startup/siryo01.pdf?R802=',
  matsuno: 'https://www.town.matsuno.ehime.jp/site/kansen-covid19/6352.html',
  matsunoPdf: 'https://www.town.matsuno.ehime.jp/uploaded/life/6250_9772_misc.pdf',
  closure: 'https://www.ehime-cgc.or.jp/news/2020-03/-9001730-089-931-2114.html',
};

const specs = {
  imabari: { label: '今治市の制度ページ' },
  imabariPdf: { label: '今治市の募集要領PDF', pages: [1] },
  matsuno: { label: '松野町の公式制度ページ' },
  matsunoPdf: { label: '松野町の交付要綱PDF', pages: [1, 2] },
  closure: { label: '愛媛県信用保証協会の取扱終了案内' },
};

const compact = text => text.normalize('NFKC').replace(/\s+/g, '');
const readable = text => text.replace(/\s+/g, ' ').trim();
const hasTitle = ($, expected) => compact($('h1').text()).includes(expected);
const assignedPdf = ($, pageUrl, pdfUrl) => $('a[href]').toArray().some(node => {
  try {
    const parsed = new URL($(node).attr('href'), pageUrl);
    parsed.hash = '';
    return parsed.href.replace(/\?R802$/, '?R802=') === pdfUrl;
  } catch {
    return false;
  }
});

export function imabariNotice($, frame = '起業チャレンジ支援事業') {
  if (!hasTitle($, '今治市スタートアップ創業支援補助金') || !assignedPdf($, urls.imabari, urls.imabariPdf)) return null;
  const heading = $('main h2').filter((_, node) => /^\(1\)申請期間$/.test(compact($(node).text())));
  const target = heading.nextUntil('h2').filter('h3').filter((_, node) => compact($(node).text()) === frame);
  const line = readable(target.next('p').text());
  if (heading.length !== 1 || target.length !== 1 || !/(?:令和|20\d\d年)/.test(line)) return null;
  return line;
}

export function imabariGuideline(pages) {
  const page = pages.get(1);
  if (!page || !compact(page).includes('今治市スタートアップ創業支援補助金')) return null;
  const text = compact(page);
  const row = text.match(/【申請受付期間】[^【]*?起業チャレンジ支援事業(令和\d+年\d+月\d+日\([^)]+\)[~〜～]令和\d+年\d+月\d+日\([^)]+\))[^【]*?ビジネスプランコンテスト実現支援事業/);
  return row ? row[1] : null;
}

export function imabariContestGuideline(pages) {
  const page = pages.get(1);
  if (!page || !compact(page).includes('今治市スタートアップ創業支援補助金')) return null;
  return compact(page).match(/【申請受付期間】[^【]*?ビジネスプランコンテスト実現支援事業(令和\d+年\d+月\d+日\([^)]+\)[~〜～]令和\d+年\d+月\d+日\([^)]+\))/)?.[1] || null;
}

export function matsunoPage($) {
  const paragraph = $('#main').text();
  return hasTitle($, '新型コロナウイルス感染症の影響を受けた町内の中小企業') &&
    compact(paragraph).includes('松野町新型コロナウイルス感染症対策資金利子補給補助金') &&
    assignedPdf($, urls.matsuno, urls.matsunoPdf);
}

export function matsunoGuideline(pages) {
  const page1 = compact(pages.get(1) || '');
  const page2 = compact(pages.get(2) || '');
  if (!page1.includes('松野町新型コロナウイルス感染症対策資金利子補給補助金交付要綱')) return null;
  const article = page1.match(/第5条[^。]{1,450}/)?.[0];
  const borrower = article?.match(/対象融資を金融機関から借り入れ[、,た]/)?.[0];
  const period = article?.match(/毎年\d{1,2}月\d{1,2}日から\d{1,2}月\d{1,2}日までの期間における支払うべき利子の額/)?.[0];
  const principal = page2.match(/2利子補給補助金の対象となる融資限度額は、同一受給者に対し\d[\d,]*万円以内とする。/)?.[0];
  return borrower && period && principal ? { borrower, period, principal } : null;
}

export function closureNotice($) {
  const results = $('main article p').toArray().flatMap(node => {
    const line = readable($(node).text());
    const products = $(node).next('table').find('td, th').toArray().map(cell => compact($(cell).text()));
    const has = suffix => products.some(name => name.includes('新型コロナウイルス感染症対策資金(' + suffix + ')'));
    return /^※?下記保証制度は[、,]?\s*\d{4}年\d{1,2}月\d{1,2}日をもって終了しました。$/.test(line) &&
      has('県独自枠') && has('全国統一枠') ? [line] : [];
  });
  return results.length === 1 ? results[0] : null;
}

async function boundedBody(response, limit) {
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

async function getDocument(key, request, parsePdf) {
  const { label, pages } = specs[key];
  const url = urls[key];
  const report = { key, label, url };
  let body;
  let charset;
  try {
    // The fixed HTTPS allowlist is not extended by page links or redirects.
    const response = await request(url, { redirect: 'manual', signal: AbortSignal.timeout(12000) });
    if (!response.ok) {
      await response.body?.cancel();
      return { report: { ...report, status: 'fetch_failed', reason: '取得できませんでした（HTTP ' + response.status + '）。' } };
    }
    charset = response.headers.get('content-type')?.match(/;\s*charset\s*=\s*["']?([a-z0-9_-]+)/i)?.[1];
    body = await boundedBody(response, pages ? 8_000_000 : 2_000_000);
  } catch {
    return { report: { ...report, status: 'fetch_failed', reason: '資料の取得に失敗しました（通信・時間・サイズ制限）。' } };
  }

  const withHash = { ...report, bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') };
  try {
    if (pages && body.subarray(0, 5).toString() !== '%PDF-') throw new Error('Not a PDF');
    const content = pages ? await parsePdf(body, pages)
      : require('cheerio').loadBuffer(body, { encoding: { transportLayerEncodingLabel: charset } });
    return { report: { ...withHash, status: 'fetched' }, content };
  } catch {
    return { report: { ...withHash, status: 'evidence_missing', reason: '資料の形式または本文を確認できませんでした。' } };
  }
}

async function parsePdfText(body, pages) {
  const { PDFParse } = require('pdf-parse');
  const pdf = new PDFParse({ data: new Uint8Array(body) });
  try {
    const result = await pdf.getText({ partial: pages });
    return new Map(result.pages.map(page => [page.num, page.text]));
  } finally {
    await pdf.destroy();
  }
}

export async function collectOfficialStage({ request = fetch, parsePdf = parsePdfText, caseId } = {}) {
  const scopes = [
    ['imabari-extension', ['imabari', 'imabariPdf']],
    ['matsuno-interest', ['matsuno', 'matsunoPdf', 'closure']],
  ].filter(([id]) => !caseId || caseId === id);
  if (!scopes.length) throw new RangeError('Unknown official review case');
  const keys = scopes.flatMap(([, ownKeys]) => ownKeys);
  const documents = new Map(await Promise.all(keys.map(async key => [key, await getDocument(key, request, parsePdf)])));
  const extract = (key, parser) => {
    const document = documents.get(key);
    if (!document?.content) return null;
    const extracted = parser(document.content);
    if (!extracted) {
      document.report.status = 'evidence_missing';
      document.report.reason = '対象制度または根拠となる記載を確認できませんでした。';
    }
    return extracted;
  };
  const im = extract('imabari', imabariNotice);
  const ip = extract('imabariPdf', imabariGuideline);
  const otherNotice = im && imabariNotice(documents.get('imabari').content, 'ビジネスプランコンテスト実現支援事業');
  const otherPdf = ip && imabariContestGuideline(documents.get('imabariPdf').content);
  const mp = extract('matsuno', matsunoPage);
  const mt = extract('matsunoPdf', matsunoGuideline);
  const end = extract('closure', closureNotice);
  const [imabari, matsuno] = collectionReviewCases.map(({ id, label, scope, previous, collected }) =>
    ({ id, label, scope, previous, collected, sources: [] }));
  function add(input, id, key, role, locator, text) {
    input.sources.push({ id, url: urls[key], scope: input.scope, revision: 'current', role, locator, text });
  }
  if (im) add(imabari, 'imabari-notice', 'imabari', 'application_deadline', '公式ページ・起業チャレンジ支援事業の申請期間', im);
  if (ip) add(imabari, 'imabari-pdf', 'imabariPdf', 'application_deadline', '募集要領PDF 1ページ・起業チャレンジ支援事業の受付期間', ip);
  if (mt) {
    add(matsuno, 'matsuno-principal', 'matsunoPdf', 'loan_principal', '交付要綱PDF 2ページ・第5条第2項', mt.principal);
    add(matsuno, 'matsuno-period', 'matsunoPdf', 'interest_period', '交付要綱PDF 1ページ・第5条第1項', mt.period);
    add(matsuno, 'matsuno-borrowers', 'matsunoPdf', 'borrower_basis', '交付要綱PDF 1ページ・第5条第1項', mt.borrower);
  }
  if (mp && end) add(matsuno, 'matsuno-closure', 'closure', 'loan_closure', '保証協会・県独自枠／全国統一枠の取扱終了', end);
  const inputs = new Map([[imabari.id, imabari], [matsuno.id, matsuno]]);
  return scopes.map(([id, ownKeys]) => {
    const input = inputs.get(id);
    const reports = ownKeys.map(key => documents.get(key).report);
    const additional = id === 'imabari-extension' && otherNotice && otherPdf ? [
      { url: urls.imabari, locator: '公式ページ・ビジネスプランコンテスト実現支援事業の申請期間', text: otherNotice },
      { url: urls.imabariPdf, locator: '募集要領PDF 1ページ・ビジネスプランコンテスト実現支援事業の受付期間', text: otherPdf },
    ] : [];
    return { input, collection: { type: 'official', documents: reports, received: reports.filter(doc => doc.status === 'fetched').length, expected: reports.length, additional } };
  });
}
