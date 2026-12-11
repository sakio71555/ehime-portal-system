const { EHIME_MUNICIPALITIES, OTHER_PREFECTURES, containsEhimeOrShikoku } = require('./jgrantsRegionRules');
const { POSTGRES_INT4_MAX } = require('./subsidySafety');

const text = value => String(value ?? '').normalize('NFKC').trim();
const result = (state, reason, duplicateId = null) => ({ state, reason, duplicateId });
const comparable = value => text(value).replace(/\s+/g, '');
const same = (a, b) => Boolean(comparable(a) && comparable(a) === comparable(b));
const regionalOffice = /[\[【](?:北海道|東北|関東|中部|近畿|中国|四国|九州|沖縄)(?:支部|監督部|支局)[\]】]/;
const headquartersRestriction = /((?:東京都内|都内)に(?:本店|本社|事務所|事業所)(?:(?:又は|または|若しくは|もしくは|、)(?:本店|本社|事務所|事業所))*を(?:有する|置く)(?:企業等?|事業者|法人|者))(?:\s*(?:とする|に限る))?(?=[。.]|$)/;
const followUp = /事前着手|実績報告|交付申請|変更申請/;
const exactRoundTitle = value => comparable(value).replace(/\(令和\d+年度\)$/, '');
const jgrantsIntakeUrl = id => `https://www.jgrants-portal.go.jp/subsidy/${id}`;

function jgrantsIntakeId(row) {
  if (row.source_type !== 'jgrants') return '';
  const id = String(row.source_external_id || '').match(/^([0-9A-Za-z]{15,18}):[^:]+$/)?.[1];
  return id && row.source_url === jgrantsIntakeUrl(id) ? id : '';
}

function sameWorkflow(row, item) {
  const [a, b] = [row, item].map(entry => entry.source_external_id.split(':')[1]);
  // A legacy import may have used the first workflow's synthetic ID before JGrants exposed its real ID.
  return a === b || (a === 'workflow-1' && !b.startsWith('workflow-')) ||
    (b === 'workflow-1' && !a.startsWith('workflow-'));
}

function comparePublishedJgrantsRound(row, matches) {
  const intakeId = jgrantsIntakeId(row);
  if (!intakeId) return null;
  const published = matches.filter(item => item.id !== row.id &&
    item.crawl_status === 'published' && item.is_active === true && jgrantsIntakeId(item) === intakeId);
  if (!published.length) return null;
  const confirmed = published.filter(item =>
    sameWorkflow(row, item) &&
    !followUp.test(text(row.title)) && !followUp.test(text(item.title)) &&
    same(exactRoundTitle(item.title), exactRoundTitle(row.title)) &&
    same(item.organization, row.organization) &&
    ['application_start_date', 'application_end_date'].every(field => same(item[field], row[field])) &&
    ['application_start_at', 'application_end_at'].every(field => {
      const time = Date.parse(row[field]);
      return Number.isFinite(time) && time === Date.parse(item[field]);
    }));
  if (confirmed.length === 1) {
    return result('duplicate', 'Jグランツの募集ID・制度名・実施機関・受付期間が公開済みの公募と一致。', confirmed[0].id);
  }
  return result('hold', '同じJグランツ募集ページに公開データがありますが、公募回・申請手続き、または正データを一意に確認できません。');
}

function sourceSearchArea(row) {
  const { workflow, detail } = row.source_payload || {};
  for (const entry of [workflow, detail]) {
    const area = text(entry?.target_area_search ?? entry?.targetAreaSearch ?? entry?.target_area);
    if (area) return area;
  }
  return '';
}

function classifyJgrantsRegion(row) {
  const area = text(row.region_text);
  const restricted = area.match(headquartersRestriction);
  if (restricted) {
    const uncertain = containsEhimeOrShikoku(area) || /ただし|その他|例外|この限りでない|都外|に限らない/.test(area);
    return result(uncertain ? 'hold' : 'excluded',
      `対象地域に「${restricted[1]}」と記載。${uncertain ? '例外・別条件を原文で確認してください。' : '愛媛県は対象外です。'}`);
  }

  const declaredAreas = sourceSearchArea(row).split(/[\s、,\/・]+/).filter(Boolean);
  if (declaredAreas.length && declaredAreas.every(name => OTHER_PREFECTURES.includes(name))) {
    if (!containsEhimeOrShikoku(area) && !/全国|地域での制限はありません/.test(area)) {
      return result('excluded', `取得元の対象地域が${declaredAreas.join('、')}に限られ、愛媛県を含みません。`);
    }
    return result('hold', '取得元の対象地域と詳細欄の記載が一致しません。');
  }

  const office = text(row.title).match(regionalOffice)?.[0];
  if (office) return result('hold', `「${office}」の管轄と申請対象地域を原文で確認してください。`);
  if (!declaredAreas.length && row.source_payload && !text(row.source_payload.workflow?.target_area_detail
    || row.source_payload.detail?.target_area_detail || row.source_payload.workflow?.targetAreaDetail
    || row.source_payload.detail?.targetAreaDetail)) {
    return result('hold', '取得元に対象地域の記載がなく、検索条件だけでは判定できません。');
  }
  if (!area || area === '不明' || (OTHER_PREFECTURES.some(name => area.includes(name))
    && !containsEhimeOrShikoku(area))) {
    return result('hold', '愛媛県が申請対象に含まれるか原文で確認してください。');
  }
  return result('ready', '');
}

function findSameProgramCandidates(row, matches) {
  const municipality = EHIME_MUNICIPALITIES.find(name => text(row.title).startsWith(name));
  return matches.filter(existing =>
    existing.id !== row.id && same(existing.title, row.title) && (
      same(existing.source_url, row.source_url) ||
      same(existing.official_url, row.official_url) ||
      (municipality && text(row.region_text).includes(municipality)
        && `${text(existing.municipality)} ${text(existing.region_text)} ${text(existing.organization)}`.includes(municipality)) ||
      (same(existing.organization, row.organization) && same(existing.application_end_date, row.application_end_date))
    ));
}

function triageJgrantsDraft(row, matches = []) {
  const region = classifyJgrantsRegion(row);
  if (region.state === 'excluded') return region;

  const candidates = findSameProgramCandidates(row, matches);
  const published = candidates.filter(item => item.crawl_status === 'published' && item.is_active);
  if (published.length === 1 && !jgrantsIntakeId(row)) {
    return result('duplicate', '制度名と取得元・自治体・実施機関のいずれかが一致。公募回と対象条件を比較してください。', published[0].id);
  }
  if (candidates.length) {
    return result('hold', `同名の候補ID: ${candidates.map(item => item.id).join('、')}。別の公募回・受付手続きかを確認してください。`);
  }
  if (region.state === 'hold') return region;
  if (followUp.test(text(row.title))) {
    return result('hold', '新規公募ではなく、届出・採択後の手続きの可能性があります。');
  }
  if (!row.application_end_date || row.application_status === '要確認') {
    return result('hold', '新規申請の締切を原文で確認してください。');
  }
  if (Number(row.amount_max_yen) > POSTGRES_INT4_MAX) {
    return result('hold', '取込金額が大きいため、制度全体の予算額と一件あたりの補助上限額を原文で確認してください。');
  }
  return region;
}

function jgrantsTriageReviewFields(triage) {
  if (triage.state === 'duplicate') {
    return { duplicate_of_id: triage.duplicateId, duplicate_reason: triage.reason };
  }
  if (triage.state === 'excluded') {
    return { admin_note: `[Jグランツ自動仕分け:地域外] ${triage.reason}` };
  }
  if (triage.state === 'hold') {
    return { admin_note: `[Jグランツ自動仕分け] ${triage.reason}` };
  }
  return {};
}

module.exports = {
  triageJgrantsDraft, jgrantsTriageReviewFields, jgrantsIntakeId, jgrantsIntakeUrl, comparePublishedJgrantsRound,
};
