// Frozen excerpts from the previously verified sources. Evidence roles and
// revision labels are fixture inputs; this is not a live document extractor.
const imabari = 'imabari-startup/fy2026/challenge';
const matsuno = 'matsuno-covid-interest/fy2020';
const imabariPage = 'https://www.city.imabari.ehime.jp/sangyou/startup/';
const imabariPdf = 'https://www.city.imabari.ehime.jp/sangyou/startup/siryo01.pdf?R802=';
const matsunoPdf = 'https://www.town.matsuno.ehime.jp/uploaded/life/6250_9772_misc.pdf';

export const collectionReviewCases = [
  {
    id: 'imabari-extension',
    label: '今治市・起業チャレンジ枠の締切延長',
    scope: imabari,
    previous: { applicationEnd: '2026-09-30' },
    collected: [
      { field: 'applicationEnd', value: '2026-09-30', evidenceIds: ['imabari-old'] },
    ],
    sources: [
      { id: 'imabari-old', scope: imabari, role: 'application_deadline', revision: 'superseded',
        url: imabariPage, locator: '延長前の受付期限（現行告知に旧日付を併記）',
        text: '起業チャレンジ支援事業：令和8年9月30日まで（延長前）' },
      { id: 'imabari-notice', scope: imabari, role: 'application_deadline', revision: 'current',
        url: imabariPage, locator: '2026年10月1日更新・（1）申請期間',
        text: '起業チャレンジ支援事業の募集期間を延長。令和8年12月28日まで。' },
      { id: 'imabari-pdf', scope: imabari, role: 'application_deadline', revision: 'current',
        url: imabariPdf, locator: '募集要領PDF 7ページ目・7. 申請受付期間',
        text: '起業チャレンジ支援事業：令和8年4月1日～令和8年12月28日（当日消印有効）' },
      { id: 'imabari-other-round', scope: 'imabari-startup/fy2026/contest', role: 'application_deadline',
        revision: 'current', url: imabariPdf, locator: '募集要領PDF 7ページ目・コンテスト実現支援枠',
        text: 'ビジネスプランコンテスト実現支援事業：令和8年12月28日まで' },
    ],
  },
  {
    id: 'matsuno-interest',
    label: '松野町・既存借入者向け利子補給',
    scope: matsuno,
    previous: { grantMaximumYen: null, applicationEnd: null, intakeKind: 'existing_borrowers' },
    collected: [
      { field: 'grantMaximumYen', value: '50000000', evidenceIds: ['matsuno-principal'] },
      { field: 'applicationEnd', value: '2026-12-31', evidenceIds: ['matsuno-period'] },
      { field: 'intakeKind', value: 'open', evidenceIds: ['matsuno-period'] },
    ],
    sources: [
      { id: 'matsuno-principal', scope: matsuno, role: 'loan_principal', revision: 'current',
        url: matsunoPdf, locator: '交付要綱PDF 2ページ・第5条第2項',
        text: '対象となる融資限度額は、同一受給者に対し5,000万円以内。' },
      { id: 'matsuno-period', scope: matsuno, role: 'interest_period', revision: 'current',
        url: matsunoPdf, locator: '交付要綱PDF 1～2ページ・第5条第1項',
        text: '毎年1月1日から12月31日までの期間における支払うべき利子の額。' },
      { id: 'matsuno-borrowers', scope: matsuno, role: 'borrower_basis', revision: 'current',
        url: matsunoPdf, locator: '交付要綱PDF 1～2ページ・第4～6条',
        text: '対象融資を金融機関から借り入れた中小企業者の支払利子を補給。' },
      { id: 'matsuno-closure', scope: matsuno, role: 'loan_closure', revision: 'current',
        url: 'https://www.ehime-cgc.or.jp/news/2020-03/-9001730-089-931-2114.html',
        locator: '県独自枠・全国統一枠の取扱終了案内',
        text: '新型コロナウイルス感染症対策資金（県独自枠・全国統一枠）の保証制度は2021年3月31日をもって終了。' },
    ],
  },
];

// Handwritten mock responses. No files, network calls, or credentials are used.
const mockProposals = {
  'imabari-extension': [
    { field: 'applicationEnd', value: '2026-12-28', evidenceIds: ['imabari-notice', 'imabari-pdf'] },
  ],
  'matsuno-interest': [
    { field: 'eligibleLoanPrincipalMaxYen', value: '50000000', evidenceIds: ['matsuno-principal'] },
    { field: 'interestPeriodText', value: '毎年1月1日から12月31日', evidenceIds: ['matsuno-period'] },
    { field: 'intakeKind', value: 'existing_borrowers', evidenceIds: ['matsuno-borrowers', 'matsuno-closure'] },
  ],
};

export function mockCollectionReviewer({ id }) {
  return { proposals: structuredClone(mockProposals[id] || []) };
}
