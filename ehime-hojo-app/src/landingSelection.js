import { cityLinks } from './directory.js';
import { getItemRegionCategories } from './portalHelpers.js';

const household = /非課税|世帯|住民|市民|町民|保護者|児童|子ども|子供|子育て|妊婦|妊産婦|出産|不妊|ひとり親|移住者|高齢者|障がい者|障害者|新婚|生活困窮|乳幼児|学生|生徒|妊娠|住宅所有者/;
const business = /個人事業|事業者|企業|法人|事業所|商工業|経営者|事業主|団体|創業|起業|事業用|産業振興|事業承継|設備投資|施設整備|店舗|農業者|漁業者|生産者|フリーランス|事業費補助|雇用主/;
const family = /子育て|出産|妊娠|妊婦|妊産婦|不妊|ひとり親|児童|子ども|子供|乳幼児|保育料|就学援助/;
const grants = /給付|手当|商品券|生活支援金|非課税|物価高騰|応援金|支援金|生活応援|祝金|祝い金/;
const sole = /個人事業|フリーランス|個人経営|自営業/;
const fields = (...values) => values.flat().filter(Boolean).join(' ').normalize('NFKC');

export function audience(item) {
  const target = fields(item.target_entities, item.target_entities_arr);
  const title = fields(item.title);
  if (/共同住宅|賃貸住宅|施設の整備を行う者|住宅.*改修を行う者/.test(title + ' ' + target)) return 'other';
  if (business.test(title) || /保育所等?整備|介護施設|福祉施設|事業実施主体/.test(title)) return 'business';
  if (business.test(target)) return household.test(target) ? 'other' : 'business';
  if (household.test(target + ' ' + title) || /(?:^|[ 、])個人(?:$|[ 、])/.test(target)) return 'personal';
  return 'other';
}

const topics = {
  construction: /建設業|建築業|工務店|建設事業者|建設現場|施工業|建設機械|建設工事業/,
  'restaurant-retail': /飲食店|飲食業|小売|商店街|商業店舗|飲食サービス|商店主/,
  manufacturing: /製造業|ものづくり|製造事業者|製造工場|製造工程|生産ライン|製造設備|加工業/,
  agriculture: /農業|農家|就農|農産|農林|畜産|漁業|水産|林業|農地|果樹|農機/,
  tourism: /観光|宿泊業|旅館|ホテル|宿泊施設|旅行業|インバウンド/,
  'beauty-salon': /美容業|美容所|美容室|美容院|理容|理美容|ネイルサロン|エステサロン|美容師/,
  'medical-welfare': /医療機関|病院|診療所|医療法人|介護事業|福祉事業|福祉施設|介護施設|社会福祉法人|障害福祉サービス|介護サービス/,
  'sales-channel': /販路|展示会|商談会|見本市|海外展開|輸出|販売促進|広告宣伝/,
  'energy-equipment': /設備投資|省エネ|脱炭素|機械装置|設備導入|設備更新|省力化/,
  'energy-saving': /省エネ|再エネ|節電|太陽光|蓄電池|断熱|脱炭素|省CO2|高効率/,
  startup: /創業|起業|開業|スタートアップ|新規開店/,
  digital: /デジタル|業務効率化|電子化|\bDX\b|IT導入|情報化|クラウド/i,
  'it-introduction': /IT導入|ソフトウェア|クラウド|業務システム|予約システム|顧客管理|会計ソフト|ECサイト/i,
  ai: /人工知能|機械学習|生成AI|\bAI\b/i,
  'sole-proprietor': sole,
  housing: /住宅|空き家|空家|移住|定住|耐震|リフォーム/,
  childcare: family,
  benefits: grants,
};
topics['startup-digital'] = new RegExp(topics.startup.source + '|' + topics.digital.source, 'i');
topics['childcare-family'] = family;
topics['housing-renovation'] = topics.housing;

export function matchesCity(item, city) {
  if (cityLinks.some(c => c.label === item.municipality)) return item.municipality === city;
  const region = fields(item.region_text, item.region);
  if (cityLinks.some(c => region.includes(c.label))) return region.includes(city);
  return getItemRegionCategories(item).includes(city);
}

function relevance(row, slug) {
  const group = audience(row);
  if (slug === 'personal-assistance') return group === 'personal' ? 1 : 0;
  if (['childcare', 'childcare-family', 'housing', 'housing-renovation', 'benefits'].includes(slug)) {
    if (group !== 'personal') return 0;
  } else if (slug !== 'energy-saving' && group === 'personal') return 0;
  const topic = topics[slug];
  if (!topic) return 0;
  const title = fields(row.title);
  if (slug === 'benefits' && (!grants.test(title) || /子ども・子育て支援金制度|取扱店|加盟店|交付金|事業者|就農/.test(title))) return 0;
  const targets = fields(row.target_entities, row.target_entities_arr);
  const expenses = fields(row.target_expenses, row.target_expenses_arr);
  const summary = fields(row.summary);
  const primary = (topic.test(title) ? 10 : 0) + (topic.test(targets) ? 7 : 0);
  const cost = topic.test(expenses);
  const industry = topic.test(fields(row.industries, row.industry_tags));
  // Generic tags and incidental mentions in the summary never qualify by themselves.
  if (!primary && (slug === 'benefits' || slug === 'sole-proprietor' ||
      !(cost || (industry && topic.test(summary))))) return 0;
  return primary + (cost ? 4 : 0) + (industry ? 2 : 0) +
    (topic.test(summary) ? 1 : 0) + (row.municipality || row.prefecture === '愛媛県' ? 1 : 0);
}

export function filterItemsForLanding(items, page, type) {
  if (type === 'area') return items.filter(item => matchesCity(item, page.region));
  return items.map(item => ({item, score: relevance(item, page.slug)}))
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.item.id - a.item.id)
    .map(entry => entry.item);
}
