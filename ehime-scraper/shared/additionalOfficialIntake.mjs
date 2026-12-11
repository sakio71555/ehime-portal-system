import disposition from './jgrantsDisposition.js';
import { proof, readOfficialIntakeDocument } from './shoryokukaOfficial.mjs';

const compact = value => String(value ?? '').normalize('NFKC').replace(/[\s\u200b]/g, '');
const native = text => text.normalize('NFKC').trim();
const newBusinessSite = 'https://shinjigyou-monodukuri.smrj.go.jp/';
const businessPdf = newBusinessSite + 'assets/documents/shinmono_application_guidelines_02.pdf';
const matsuyamaSite = 'https://www.city.matsuyama.ehime.jp/kurashi/kurashi/hojokin/jutentaisaku.html';
const cityDocs = new URL('jutentaisaku.files/', matsuyamaSite).href;
const zehRules = cityDocs + 'datsutansoR8youkou.pdf';
const zehGuide = cityDocs + 'datsutanso_tebiki.pdf';
const publicReady = { source_type: 'official', crawl_status: 'draft', is_active: false, application_status: '公募中' };

const business = Object.freeze({
  ...publicReady, id: 'shinmono-new-business-2', source_external_id: 'smrj-shinmono-new-business-2',
  title: '新事業進出・ものづくり商業サービス補助金（第2回・新事業進出枠）',
  official_url: businessPdf, source_url: newBusinessSite, application_start_date: '2026-11-30',
  application_end_date: '2026-12-25', application_end_at: '2026-12-25T15:00:00+09:00',
  region_text: '国内に本社と補助事業実施場所を有すること（愛媛県を含む）',
  target_entities_arr: Object.freeze(['既存事業とは異なる新市場・高付加価値事業へ進出する国内の中小企業者等']),
  target_expenses_arr: Object.freeze(['機械装置・システム構築費', '建物費', '運搬費', '技術導入費', '知的財産権等関連経費',
    '外注費', '専門家経費', 'クラウドサービス利用費', '原材料費', '広告宣伝・販売促進費']),
  amount_text: '最大7,000万円（従業員101人以上、賃上げ特例で9,000万円）',
  subsidy_rate_text: '1/2（地域別最低賃金引上げ特例で2/3）',
});

const zeh = Object.freeze({
  ...publicReady, id: 'matsuyama-decarbonization-zeh-2026', source_external_id: 'matsuyama-decarbonization-zeh-2026',
  title: '松山市脱炭素加速化補助金（2026年度・ZEH）',
  official_url: matsuyamaSite, source_url: zehRules, application_start_date: '2026-06-01',
  application_end_date: '2026-12-28', application_end_at: '2026-12-28T17:00:00+09:00',
  region_text: '愛媛県松山市内の自己居住用戸建住宅',
  target_entities_arr: Object.freeze(['松山市内で常時居住する新築ZEHを建築または購入する個人（要綱の対象要件あり）']),
  target_expenses_arr: Object.freeze(['新築注文住宅または新築建売戸建住宅のZEH導入に係る対象経費']),
  amount_text: '1戸あたり上限110万円',
  subsidy_rate_text: '補助対象経費の実支出額と110万円のいずれか低い額（千円未満切り捨て）',
});

const yearDate = (year, month, day) => [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
function check(row, deadlineAt, facts, now = Date.now()) {
  return { outcome: 'verified', intake: 'new_application', appliesToEhime: true, deadlineAt, fields: facts,
    fingerprint: disposition.draftFingerprint(row), verifiedAt: new Date(now).toISOString() };
}

async function verifyBusiness(row, { request, parser, now } = {}) {
  const [notice, materials, pdf] = await Promise.all([
    readOfficialIntakeDocument(newBusinessSite, null, request, parser),
    readOfficialIntakeDocument(newBusinessSite + 'document', null, request, parser),
    readOfficialIntakeDocument(businessPdf, [1, 8, 9, 18], request, parser),
  ]);
  const $ = notice.body;
  const docs = materials.body;
  const current = docs('main a[href]').filter((_, link) =>
    /^第2回公募要領/.test(compact(docs(link).text())));
  const block = $('h3').filter((_, h) => compact($(h).text()) === '第2回公募スケジュール').parent();
  const time = label => {
    const term = block.find('dt').filter((_, dt) => compact($(dt).text()) === label);
    return term.length === 1 ? term.next('dd').find('time').attr('datetime') : null;
  };
  const begin = time('申請受付'), end = time('応募締切');
  const cover = compact(pdf.body.get(1));
  const frame = compact(pdf.body.get(8));
  const terms = compact(pdf.body.get(9));
  const eligible = compact(pdf.body.get(18)).match(/日本国内に本社及び補助事業実施場所を有する[^。]+ものに限ります/);
  const deadline = cover.match(/令和(\d+)年(\d+)月(\d+)日\([^)]+\)(\d{2}:\d{2})まで/);
  const max = terms.match(/従業員数101人以上([\d,]+)万円\(([\d,]+)万円\)/);
  const rate = terms.match(/地域別最低賃金引上げ特例[^。]+?補助率を適用/);
  const expenses = terms.match(/補助対象経費(.+)$/)?.[1];
  if (block.length !== 1 || current.length !== 1 ||
      new URL(current.attr('href'), newBusinessSite).href !== businessPdf ||
      !begin?.startsWith(row.application_start_date + 'T') ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(end || '') || !deadline ||
      end !== yearDate(Number(deadline[1]) + 2018, deadline[2], deadline[3]) + 'T' + deadline[4] ||
      !cover.includes('新事業進出・ものづくり商業サービス補助金公募要領(第2回)') || !eligible ||
      !frame.includes('1-2-2.新事業進出枠') || !/異なる新市場・高付加価値事業への進出/.test(frame) ||
      !max || !rate || !terms.includes('1/2(2/3)') || !expenses ||
      !row.target_expenses_arr.every(name => expenses.includes(compact(name)))) {
    throw new Error('第2回の新事業進出枠について、公式日程・公募要領の対象要件や金額を照合できません。');
  }
  return check(row, end + ':00+09:00', {
    title: proof(pdf, '公募要領PDF 1・8ページ：制度名、公募回・新事業進出枠', cover.slice(0, 82), business.title),
    region_text: proof(pdf, '公募要領PDF 18ページ：補助対象者の国内要件', eligible[0], business.region_text),
    target_entities_arr: proof(pdf, '公募要領PDF 8ページ：新事業進出枠の概要', frame.slice(frame.indexOf('1-2-2.新事業進出枠'), frame.indexOf('1-2-2.新事業進出枠') + 94), business.target_entities_arr),
    target_expenses_arr: proof(pdf, '公募要領PDF 9ページ：新事業進出枠の対象経費', expenses, business.target_expenses_arr),
    application_end_date: proof(notice, '第2回公募スケジュール：応募締切（PDF 1ページと照合）', end, end.slice(0, 10)),
    amount_text: proof(pdf, '公募要領PDF 9ページ：従業員規模別上限', max[0], `最大${max[1]}万円（従業員101人以上、賃上げ特例で${max[2]}万円）`),
    subsidy_rate_text: proof(pdf, '公募要領PDF 9ページ：新事業進出枠の補助率', '1/2(2/3) ' + rate[0], business.subsidy_rate_text),
  }, now);
}

async function verifyZeh(row, { request, parser, now } = {}) {
  const notice = await readOfficialIntakeDocument(matsuyamaSite, null, request, parser);
  const $ = notice.body;
  const owningLink = (url) => $('main a[href]').toArray().some(link => new URL($(link).attr('href'), matsuyamaSite).href === url);
  const frames = $('main tr').filter((_, tr) => compact($(tr).children().eq(1).text()).startsWith('ZEH(ネット・ゼロ・エネルギーハウス)'));
  const cells = frames.children().map((_, cell) => compact($(cell).text())).get();
  const terms = $('main p').toArray().map(element => compact($(element).text()))
    .filter(line => /^【交付申請】〇受付期間:令和/.test(line));
  const date = terms[0]?.match(/令和\d+年\((\d{4})年\)(\d+)月(\d+)日\([^)]*\)[~〜]令和\d+年\((\d{4})年\)(\d+)月(\d+)日\([^)]*\)【(\d{2}:\d{2})必着】/);
  if (frames.length !== 1 || cells.at(-1) !== '受付中' || terms.length !== 1 || !date ||
      date[1] + '-' + date[2].padStart(2, '0') + '-' + date[3].padStart(2, '0') !== row.application_start_date ||
      !owningLink(zehRules) || !owningLink(zehGuide)) {
    throw new Error('松山市のZEH枠の受付中表示・申請締切・現行要綱を確認できません。');
  }
  const [rules, guide] = await Promise.all([
    readOfficialIntakeDocument(zehRules, [3, 10], request, parser),
    readOfficialIntakeDocument(zehGuide, [3, 15], request, parser),
  ]);
  const scope = compact(guide.body.get(3));
  const costs = compact(guide.body.get(15));
  const rule = compact(rules.body.get(10));
  const ceiling = rule.match(/ZEH次に掲げる額のうち,いずれか低い方の額\(千円未満切捨て\)\(1\)補助対象経費の合計額\(2\)(\d+)万円/);
  if (!compact($('main h1').text()).includes('松山市脱炭素加速化補助金') ||
      !scope.includes('市内の自己の居住の用に供する一戸建ての専用住宅') || !scope.includes('申請者が、常時居住すること') ||
      !compact(rules.body.get(3)).includes('補助対象事業を実施する個人') ||
      !costs.includes('新築注文住宅の建築・新築建売戸建住宅の購入ZEH') ||
      !ceiling || !cells[2]?.includes('上限' + ceiling[1] + '万円')) {
    throw new Error('ZEH枠の要綱と申請手引きが一致しないか、対象条件を読み取れません。');
  }
  const endDate = yearDate(date[4], date[5], date[6]);
  return check(row, `${endDate}T${date[7]}:00+09:00`, {
    title: proof(notice, '松山市の募集ページ：制度名・ZEHの受付状況', native($('main h1').text()) + ' / ' + cells.join(' '), zeh.title),
    region_text: proof(guide, '申請の手引き PDF 3ページ：市内の自己居住用住宅', scope.match(/市内の自己の居住の用に供する[^。]+。/)[0], zeh.region_text),
    target_entities_arr: proof(guide, '申請の手引き PDF 3ページ：ZEHの主な条件', scope.slice(scope.indexOf('申請者が、常時居住すること'), scope.indexOf('申請者が、常時居住すること') + 65), zeh.target_entities_arr),
    target_expenses_arr: proof(guide, '申請の手引き PDF 15ページ：ZEHの導入手法', costs.match(/新築注文住宅の建築・新築建売戸建住宅の購入ZEH\d+万円\/戸/)[0], zeh.target_expenses_arr),
    application_end_date: proof(notice, '受付期間等：交付申請（実績報告とは別）', terms[0], endDate),
    amount_text: proof(rules, '交付要綱 PDF 10ページ：ZEHの補助額', ceiling[0], `1戸あたり上限${ceiling[1]}万円`),
    subsidy_rate_text: proof(rules, '交付要綱 PDF 10ページ：ZEHの算定方法', ceiling[0], `補助対象経費の実支出額と${ceiling[1]}万円のいずれか低い額（千円未満切り捨て）`),
  }, now);
}

export const additionalOfficialIntakes = Object.freeze([
  { row: business, verify: verifyBusiness, organization: '独立行政法人 中小企業基盤整備機構',
    searchTitle: '新事業進出%ものづくり%補助金', amountMax: 70_000_000, prefecture: '全国',
    description: '第2回の新事業進出枠。補助上限は従業員数や賃上げ特例により異なります。' },
  { row: zeh, verify: verifyZeh, organization: '松山市', searchTitle: '松山市%脱炭素加速化%補助金',
    amountMax: 1_100_000, prefecture: '愛媛県', municipality: '松山市',
    description: '令和8年度のZEH枠。予算上限に達し次第終了します。交付決定前の契約・工事は原則対象外です。' },
]);
