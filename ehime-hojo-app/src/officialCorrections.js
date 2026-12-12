import { getApplicationStatus } from './portalHelpers.js';
import reviewed from './officialDecember.json' with { type: 'json' };

const masaki = 'https://www.town.masaki.ehime.jp/soshiki/54/26991.html';
const matsuyama = 'https://www.city.matsuyama.ehime.jp/kurashi/iryo/bosikenko/syussankosodateouen.html';

// Corrections are bound to the reviewed source revision.
export function officialCorrection(row) {
  const isMasaki = row.id === 1064 && row.title === '松前町出産世帯応援補助金'
    && row.official_url === masaki && row.target_entities === '法人'
    && row.fetched_at === '2026-04-16T10:31:44.620285+00:00';
  const isMatsuyama = row.id === 878 && row.title === '妊婦支援給付金（旧：松山市出産・子育て応援金）'
    && row.official_url === matsuyama && row.application_end_date === '2025-04-01'
    && row.fetched_at === '2026-04-16T10:03:22.916495+00:00';
  if (!isMasaki && !isMatsuyama) return row;
  const target = isMasaki ? '対象児童の父または母（住所・居住・養育などの要件あり）' : '妊婦給付認定者（妊婦・産婦）';
  const amount = isMasaki ? '出生時に父母等がともに36歳未満なら児童1人につき上限30万円、いずれかが36歳以上なら上限20万円'
    : '妊娠時は妊婦1人につき5万円、出産後等は胎児の数×5万円';
  return {
    ...row, application_status: '要確認', application_start_date: null, application_end_date: null,
    deadline: null, application_period_text: isMasaki ? '申請時期は松前町子育て支援課へ確認' : '面談・訪問等で案内される申請方法と期限を松山市に確認',
    target_entities: target, target_entities_arr: [target], amount, amount_text: amount,
    amount_max_yen: isMasaki ? 300000 : null, official_checked_at: '2026-12-12',
    summary: isMasaki
      ? '松前町では2025年4月1日から2027年3月31日までに生まれた児童の父母等に、育児用品や対象家電の購入費を補助します。この日付は出生の条件です。母子健康手帳の交付日から児童が1歳に達する日までに購入と支払いを終えたか、領収書で確認してください。'
      : '松山市の妊婦支援給付金は妊娠時と出産後等で計算方法が異なります。妊娠届出時の面談や「こんにちは赤ちゃん訪問」などの案内に沿って、窓口・オンライン・郵送で申請できます。',
    ...(isMasaki ? { purposes: ['子育て支援'], tags: ['子育て'] } : { target_expenses: null, target_expenses_arr: [] }),
    source_evidence: [
      ...(row.source_evidence || []),
      { field: 'eligibility_text', url: row.official_url, locator: isMasaki ? '対象者・補助対象経費' : '給付対象と申請方法' },
      { field: 'grant_amount_text', url: row.official_url, locator: isMasaki ? '補助金の額' : '給付額' },
    ],
  };
}

export function guardFields(row, issues) {
  const result = { ...row };
  if (issues.includes('申請期間の逆転')) {
    result.application_status = getApplicationStatus(row);
    result.application_start_date = null;
    result.application_end_date = null;
    result.application_period_text = '日付に不整合があるため、実施機関でご確認ください。';
    result.deadline = null;
  }
  if (issues.includes('対象者が法人のみ')) {
    result.target_entities = '対象区分は確認中です。公式の要件をご確認ください。';
    result.target_entities_arr = [result.target_entities];
  }
  return result;
}


export function publicRow(row) {
  const entry = reviewed[row.id];
  if (entry && Object.entries(entry.match).every(([k, value]) => JSON.stringify(row[k]) === JSON.stringify(value))) {
    return { ...row, ...entry.patch, source_evidence: [...(row.source_evidence || []), ...entry.patch.source_evidence] };
  }
  const current = officialCorrection(row);
  const issues = [];
  const { application_start_date: start, application_end_date: end, title } = current;
  if (start && end && start > end) issues.push('申請期間の逆転');
  const target = current.target_entities_arr?.join('・') || current.target_entities;
  if (/出産|妊婦|子育て|出生|乳幼児|育児|子ども|こども|結婚新生活/.test(title) && target === '法人') issues.push('対象者が法人のみ');
  return issues.length ? guardFields(current, issues) : current;
}
