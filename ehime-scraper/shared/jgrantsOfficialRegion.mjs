import { readOfficialIntakeDocument } from './shoryokukaOfficial.mjs';
import triage from './jgrantsTriage.js';
import regions from './jgrantsRegionRules.js';

const { jgrantsIntakeId, jgrantsIntakeUrl } = triage;
const { OTHER_PREFECTURES } = regions;
const preFeedSecond = 'a0WfQ000004MnxRUAS';
const preFeedPage = 'https://gx-prefeed2026.jp/';
const preFeedGuide = 'https://gx-prefeed2026.jp/doc2/gx-prefeed2026_kobo_yoryo_2.pdf';
const metiRegionList = 'https://www.meti.go.jp/press/2026/04/20260424007/20260424007.html';
const kagawaRegionList = 'https://www.pref.kagawa.lg.jp/kigyoritti/topics/2026gx01.html';
const compact = value => String(value ?? '').normalize('NFKC').replace(/[\s\u200b]/g, '');
const hold = reason => ({ state: 'hold', reason });

async function readSelectedRegions(read) {
  let primary;
  try {
    primary = await read(metiRegionList);
  } catch {
    // A selected local government also publishes the complete national list for this call.
    const local = await read(kagawaRegionList);
    const $ = local.body;
    const section = $('p').filter((_, p) => compact($(p).text()).startsWith('(1)コンビナート等再生型'));
    return { url: local.url, list: section.length === 1 ? compact(section.text()).split('有望地域:')[1] : '' };
  }
  const $ = primary.body;
  const section = $('h3').filter((_, heading) => compact($(heading).text()).startsWith('(1)コンビナート等再生型'));
  return { url: primary.url, list: section.length === 1 ? compact(section.next('p').text()) : '' };
}

export async function checkOfficialJgrantsRegion(row, { read = readOfficialIntakeDocument } = {}) {
  if (jgrantsIntakeId(row) !== preFeedSecond) return null;
  const title = compact(row.title);
  if (!title.includes('コンビナート等再生Pre-FEED補助金') || !title.includes('二次公募') ||
      /事前着手|実績報告|変更申請/.test(title) ||
      row.application_start_date !== '2026-12-11' || row.application_end_date !== '2027-01-29' ||
      Date.parse(row.application_end_at) !== Date.parse('2027-01-29T18:00:00+09:00')) {
    return hold('Pre-FEED二次公募の識別情報または受付期間が一致しません。');
  }

  try {
    const [page, guide, area] = await Promise.all([
      read(preFeedPage), read(preFeedGuide, [8, 23]), readSelectedRegions(read),
    ]);
    const $ = page.body;
    const links = new Map($('a[href]').toArray().map(link =>
      [compact($(link).text()), $(link).attr('href')]));
    const guideLink = [...links].find(([label]) => label.startsWith('公募要領【二次公募】'))?.[1];
    const requirement = compact(guide.body.get(8));
    const period = compact(guide.body.get(23));
    const match = area.list?.match(/^(.+?)計(\d+)地域[。.]?$/);
    const eligible = match?.[1].split(/[、,]/);
    if (links.get('jGrants申請ページ') !== jgrantsIntakeUrl(preFeedSecond) ||
        !guideLink || new URL(guideLink, preFeedPage).href !== preFeedGuide ||
        !/コンビナート等再生型」のGX戦略地域・有望地域において事業を行う民間事業者/.test(requirement) ||
        /愛媛|この限りでない|地域外でも/.test(requirement) ||
        !/令和8年12月11日\(金\)[~～〜]令和9年1月29日\(金\)18時まで/.test(period) ||
        !eligible || new Set(eligible).size !== Number(match[2]) ||
        !eligible.every(name => OTHER_PREFECTURES.includes(name) || name === '川崎市')) {
      return hold('公式の二次公募要領と対象地域一覧を照合できませんでした。掲載対象外には移しません。');
    }

    return {
      state: 'excluded',
      reason: `Pre-FEED二次公募の実施場所はコンビナート等再生型のGX戦略地域・有望地域に限定。対象地域（${eligible.join('、')}）に愛媛県は含まれません。\n公募要領 p.8・p.23: ${preFeedGuide}#page=8\n対象地域一覧: ${area.url}`,
    };
  } catch {
    return hold('Pre-FEED二次公募の公式資料を取得できませんでした。掲載対象外には移しません。');
  }
}
