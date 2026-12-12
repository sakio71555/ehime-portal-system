import { getApplicationStatus } from './portalHelpers.js';

// Municipality homepages from https://www.pref.ehime.jp/page/14990.html
const cities = [
  ['松山市', 'matsuyama', '子育て・住まいの支援は世帯や物件の条件を、店舗・設備の支援は事業所の所在地を確認しましょう。'],
  ['今治市', 'imabari', '世帯向けの給付と企業立地の奨励金は別の制度です。創業時には開業日と事業所の契約日を分けて確認しましょう。'],
  ['宇和島市', 'uwajima', '暮らしの支援と、企業競争力強化などの事業支援を分けて掲載。出展や販路開拓は申込み前に対象経費を確認しましょう。'],
  ['新居浜市', 'niihama', '住宅の支援は物件所在地と工事の着手日、事業の支援は設備を導入する場所を確認しましょう。', 'city.niihama.lg.jp'],
  ['西条市', 'saijo', '移住・定住の制度を探すときは転入日と転入前の住所、住宅を取得する時期を確認しましょう。'],
  ['大洲市', 'ozu', '空き家の活用は居住用と店舗用で条件が異なるため、用途と改修前の相談先を確認しましょう。'],
  ['西予市', 'seiyo', '農業や移住に関する支援は、就農する地区、転入先と手続きの順序に注目してください。'],
  ['八幡浜市', 'yawatahama', '農水産業の支援は個人経営と団体の区分、暮らしの支援は世帯の要件を確認しましょう。'],
  ['四国中央市', 'shikokuchuo', '医療費の助成は、治療日と申請期限が別に定められていないか確認しましょう。'],
  ['久万高原町', 'kumakogen', '移住や住まいの支援では転入前の相談、物件登録と契約の時期が確認ポイントです。', 'kumakogen.jp'],
  ['伊予市', 'iyo', '伊予市の窓口で住所要件を確認してください。伊予郡の松前町・砥部町は別の自治体です。', 'city.iyo.lg.jp'],
  ['東温市', 'toon', '子育てや通学に関する支援では、居住地のほか学校や施設の所在地も確認しましょう。'],
  ['上島町', 'kamijima', '島しょ部の移動に関する助成を探す場合は、対象航路と利用目的を確認しましょう。', 'town.kamijima.lg.jp'],
  ['松前町', 'masaki', '出産世帯向けの支援では、対象児童の生年月日、購入日、申請期限を分けて確認しましょう。'],
  ['砥部町', 'tobe', '工房や店舗の支援は事業所の場所、住宅の支援は居住者と所有者の要件に注目してください。'],
  ['内子町', 'uchiko', '町内での創業や改修は、対象地区に含まれるか、契約前の相談が必要かを確認しましょう。'],
  ['伊方町', 'ikata', '生活や交通の支援は、対象となる地区、利用する経路と申請者の住所を確認しましょう。'],
  ['松野町', 'matsuno', '利子補給を探す場合は既存の借入が対象かを先に確認し、利子の計算期間と申請期間を区別しましょう。'],
  ['鬼北町', 'kihoku', '就農や事業の引継ぎは、開始する時期と町内での活動実績の要件を確認しましょう。'],
  ['愛南町', 'ainan', '漁業・農業などの事業向け制度は、事業の実施場所と申請主体が個人か団体かを確認しましょう。'],
];

export const cityLinks = cities.map(([label, slug, guide, host]) => ({
  label, slug, guide, to: '/area/' + slug,
  official: 'https://www.' + (host || (label.endsWith('市') ? 'city.' : 'town.') + slug + '.ehime.jp') + '/',
}));

export const PAGE_SIZE = 30;
export const directoryPath = page => page === 1 ? '/ehime-subsidy/' : '/ehime-subsidy/page/' + page;

export function directoryRows(items) {
  const priority = ['公募中', '予告', '要確認', '受付終了'];
  return items.map(item => ({ ...item, status: getApplicationStatus(item) }))
    .sort((a, b) => priority.indexOf(a.status) - priority.indexOf(b.status) || b.id - a.id);
}
