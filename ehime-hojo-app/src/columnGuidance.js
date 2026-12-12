const wasteSource = 'https://www.pref.ehime.jp/page/9852.html';
const wasteBody = `
  <h2>令和8年度分は予算上限に達し、募集終了</h2>
  <p>愛媛県の「優良産業廃棄物処理業者育成支援事業」は、県が令和8年度の募集終了を発表しています。以下は今年度の条件を振り返るためのものです。次の募集の有無や条件が同じとは限りません。</p>
  <p><a href="${wasteSource}">愛媛県循環型社会推進課の終了案内・交付要綱</a>（県ページ更新：2026年4月23日）</p>
  <h2>何を導入するかで上限が変わります</h2>
  <p>県内の産業廃棄物処理事業者向けの支援には、認証や電子化に関するものと、計量・人材育成などに関するものがあります。設備全般を一律に補助する制度ではありません。</p>
  <table><caption>令和8年度の補助率と限度額</caption>
  <thead><tr><th>目的</th><th>補助率</th><th>上限</th></tr></thead>
  <tbody>
    <tr><td>エコアクション21の初回認証</td><td>5分の4以内</td><td>計22万円</td></tr>
    <tr><td>電子マニフェストの新規加入に必要なパソコン</td><td>2分の1以内</td><td>10万円</td></tr>
    <tr><td>収集運搬車両の重量計測機器</td><td>2分の1以内</td><td>新設・更新200万円、一部改修100万円</td></tr>
    <tr><td>産廃処理に関わる人材育成</td><td>2分の1以内</td><td>35万円</td></tr>
    <tr><td>ドローン購入・操作等の研修</td><td>2分の1以内</td><td>50万円</td></tr>
  </tbody></table>
  <h2>見積書のどこを見ればよいか</h2>
  <p>初回認証の22万円は、認証・登録の8万8千円と登録審査の13万2千円に分かれます。審査人の旅費は含めず、費目ごとに整理しましょう。電子マニフェスト加入用のパソコンは工事費を除いた購入費が対象です。</p>
  <p>計量機器は新設・更新と一部改修で上限が異なります。例えば対象経費が300万円なら、半額は150万円です。新設なら上限内ですが、一部改修なら100万円までになります。これは条件の違いを示す計算例で、交付を保証するものではありません。</p>
  <h2>研修を検討するときの確認事項</h2>
  <p>県内事業所の役職員が県外の研修に参加するのか、社内開催で県外講師を招くのかで、旅費や受講費、謝金の扱いが変わります。次回の実施を前提に支出せず、募集案内の対象者と手続きの順序を県に確認してください。</p>
  <p><a href="/subsidy/1223">この制度の掲載情報と参照先</a></p>`;

// Apply the reviewed copy only to the specific public text that was audited.
export function editorialColumn(row) {
  if (row?.slug !== 'ehime-industrial-waste-subsidy' || !row.content) return row;
  const revision = [...row.content].reduce((h, c) => Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0, 2166136261);
  if (row.content.length !== 1476 || revision !== 3595799026) return row;
  return { ...row, content: wasteBody,
    meta_description: '令和8年度の愛媛県優良産業廃棄物処理業者育成支援事業は募集終了。認証・電子化・計量機器・研修等の補助率と上限額を、県の案内に基づき比較します。' };
}

const startup = ['/purpose/startup', '創業・起業の制度'];
const energy = ['/purpose/energy-saving', '省エネ関連の制度'];
const equipment = ['/feature/energy-equipment', '設備投資・省エネ特集'];
const sole = ['/feature/sole-proprietor', '個人事業主の確認ポイント'];
const construction = ['/feature/construction', '建設業向け特集'];
const market = ['/feature/sales-channel', '販路開拓特集'];
const business = ['/ehime-subsidy/', '愛媛県の制度一覧'];
const agriculture = ['/feature/agriculture', '農林水産業向け特集'];
const tourism = ['/feature/tourism', '観光・宿泊業向け特集'];
const waste = ['/subsidy/1223', '産業廃棄物処理業者向け制度'];
const guide = 'https://www.pref.ehime.jp/page/61933.html';

// These are navigation and reading notes, not citations for the original author's claims.
export const readingNotes = new Map([
  ['leather-industry-subsidy-2026', ['単独の申請か団体・グループの申請かを最初に分け、代表者と各参加者が負担する費用を整理しましょう。', ['/feature/manufacturing', '製造業向け特集']]],
  ['uwajima-competitive-strengthening-subsidy', ['工業用の給水契約ごとに、年間の使用量と各月の基本使用量を超えた分を分けて確認しましょう。', ['/subsidy/1761', '宇和島市企業競争力強化支援事業補助金']]],
  ['ehime-industrial-waste-subsidy', ['事業全体の予算と、事業者ごとの補助限度額は別です。年度と支援の区分を照合してください。', waste, wasteSource, '愛媛県の募集結果・交付要綱']],
  ['energy-efficiency-subsidy-ehime', ['更新前後の消費電力を、同じ稼働時間と生産量で比べられるようにしましょう。', energy]],
  ['koumuten-kensetsugyou-hojyokin', ['登録事業者が申請し施主に還元する住宅の補助と、工務店自身の設備投資への補助を区別しましょう。', construction]],
  ['individual-business-subsidies', ['屋号だけで判断せず、募集要領の対象者に個人事業主が含まれるか、開業日の証明に何が必要かを確認しましょう。', sole]],
  ['ehime-startup-subsidies', ['開業前と開業後で選べる支援が変わります。事業所を置く市町ごとに、開業届と契約の時期を整理しましょう。', ['/subsidy/852', '今治市の創業支援の例'], 'https://www.city.imabari.ehime.jp/sangyou/startup', '今治市の創業支援案内']],
  ['subsidy-grant-difference', ['名称だけで返済や審査の有無は判断せず、交付要件・申請先・支払時期を比べてください。', business]],
  ['recycle-energy-subsidy-ehime', ['発電設備と熱利用設備は用途が異なります。給湯や乾燥など、使う熱の量と季節変動を整理しましょう。', energy]],
  ['co2-reduction-subsidy-ehime', ['同じ事業名でも公募ごとに執行団体と対象設備が異なります。公募回と申請先をセットで確認してください。', energy]],
  ['construction-industry-subsidies', ['現場で使用する機器と事務所のシステムを分け、購入とリースの扱いを確認しましょう。', construction]],
  ['ehime-subsidy-investment-support', ['過去の募集額を設備予算に使わず、今回の要領から対象となる機器と設置費を抜き出しましょう。', equipment]],
  ['ehime-subsidy-2026', ['経費区分ごとの制限と全体の上限を分けて確認してください。公募回ごとに期限も照合しましょう。', ['/subsidy/1570','中小企業者収益力強化補助金']]],
  ['building-subsidies-economy-ehime', ['元請・下請のどちらが費用を負担し、申請者と見積書の宛名が一致しているかを確認しましょう。', construction]],
  ['jigyou-saikouchiku', ['共同申請に関する過去の解説です。新たな公募があることを示すものではありません。', startup]],
  ['cable-tv-disaster-resistant-2026', ['自治体と通信事業者の役割、対象となる伝送路の範囲を図面で整理しましょう。', business]],
  ['glocal-business-support-2024', ['地域資源の調達先と新たな販売先を分け、連携先の確認書が必要かを確認しましょう。', market]],
  ['shunou-shien-2024', ['就農前の研修と就農後の経営支援では資金の用途が異なります。貸付か給付かも窓口で確認してください。', agriculture]],
  ['guide-1777162276469', ['採択通知と交付決定通知を分け、発注可能日を募集要領と通知書の両方で確認してください。', startup]],
  ['guide-1777162206064', ['出資者ごとの議決権や役員の兼務状況を一覧にし、該当する公募の定義と照合しましょう。', business]],
  ['guide-1777162025124', ['支払日と入金見込み日を資金繰り表に記入し、立替が必要な期間を見積もりましょう。', sole]],
  ['guide-1777161754897', ['本文の計算例と実際の公募条件を区別し、対象経費に補助率を掛けた額と上限額を比較してください。', waste, wasteSource, '愛媛県の補助率・上限額の実例（募集終了）']],
  ['shokibo-jizokuka-hojo-2024', ['過去の募集枠と現在の公募を区別し、商工会等への書類発行依頼の期限も確認してください。', market]],
  ['lifesupport-2024', ['試作・実証・販売のどの段階に支援があるかを、対象事業の欄で確認してください。', market]],
  ['kanko-shoryoku-hojo-2026', ['省力化したい業務を特定し、繁忙期の導入前後で何時間削減できるかを整理しましょう。', tourism]],
  ['haccp-hard-business-2024', ['工場の改修箇所と衛生管理上の課題を対応付け、輸出先ごとの要件と照合しましょう。', agriculture]],
  ['rx-equipment-introduction-support-2024', ['機器本体と周辺設備、保守料を分け、どこまでが導入費に含まれるかを確認してください。', ['/subsidy/1131','愛媛県RX設備導入支援事業費補助金']]],
]);

export function columnGuidance(slug) {
  const note = readingNotes.get(slug);
  if (!note) return null;
  const [text, [path, label], url = guide, source = '愛媛県の中小企業支援策一覧'] = note;
  return {text, path, label, url, source};
}
