import { buildReviewChecks, validateIssueAnswers } from './compare-collection-review-api.mjs';
import { compareCollectionReview, extractInterestPeriod, lastDate } from './compare-collection-review.mjs';
import { collectOfficialStage } from './collection-official-stage.mjs';
import { collectionReviewCases, mockCollectionReviewer } from './fixtures/collection-review.mjs';

export const stageScenarios = ['missing', 'complete'];

const noProposalReasons = {
  grantMaximumYen: '資料に記載されているのは、補給対象となる融資の限度額です。補助額自体の上限は確認できません。',
  applicationEnd: '申請期限は確認できません。利子の計算期間は申請期限ではありません。',
  newBorrowerIntake: '対象融資の取扱終了案内が未取得のため、新規利用の受付区分を確認できません。',
  existingBorrowerEligibility: '既存借入者を補給の対象とする要件を確認できません。',
};

function prepareMock(input, issues) {
  const { proposals } = mockCollectionReviewer(input);
  const values = new Map(proposals.map(({ field, ...proposal }) => [field, proposal]));
  const intake = values.get('intakeKind');
  for (const { field, role, value } of [
    { field: 'newBorrowerIntake', role: 'loan_closure', value: 'closed_target_loan' },
    { field: 'existingBorrowerEligibility', role: 'borrower_basis', value: 'eligible' },
  ]) {
    const evidenceIds = intake?.evidenceIds.filter(id => input.sources.some(source => source.id === id && source.role === role));
    if (evidenceIds?.length) values.set(field, { value, evidenceIds });
  }
  const evidence = new Map(input.sources.map(source => [source.id, source.id]));
  const answers = Object.fromEntries(buildReviewChecks(issues).map(({ field }) => {
    const value = values.get(field);
    return [field, value && value.evidenceIds.every(id => evidence.has(id))
      ? { outcome: 'proposal', field, ...value }
      : { outcome: 'no_proposal', reason: noProposalReasons[field] || '確認に必要な公式資料が揃っていません。' }];
  }));
  return validateIssueAnswers(input, issues, answers, evidence);
}

const apiErrors = {
  incomplete_review: '実APIの応答が途中で終了したため、修正候補を確認できませんでした。',
  invalid_review: '実APIの応答に不足または形式違反があったため、修正候補を採用しませんでした。',
  request_failed: '実APIと通信できないか、応答が時間内に取得できませんでした。',
};

function rulesFor(input) {
  return compareCollectionReview(input, () => ({ proposals: [] })).rulesOnly;
}

function prepareOfficial(input, issues) {
  const sourcesByRole = role => input.sources.filter(source => source.role === role);
  const proposal = (field, value, sources) => value && sources.length
    ? { outcome: 'proposal', field, value, evidenceIds: sources.map(source => source.id) } : null;
  const deadlines = sourcesByRole('application_deadline');
  const dates = new Set(deadlines.map(source => lastDate(source.text.normalize('NFKC'))));
  const principal = sourcesByRole('loan_principal');
  const digits = principal[0]?.text.match(/同一受給者に対し(\d[\d,]*)万円以内/)?.[1];
  const periods = sourcesByRole('interest_period');
  const candidates = {
    applicationEnd: deadlines.length === 2 && dates.size === 1 ? proposal('applicationEnd', [...dates][0], deadlines) : null,
    eligibleLoanPrincipalMaxYen: digits ? proposal('eligibleLoanPrincipalMaxYen', String(BigInt(digits.replaceAll(',', '')) * 10000n), principal) : null,
    interestPeriodText: periods[0] ? proposal('interestPeriodText', extractInterestPeriod(periods[0].text), periods) : null,
    existingBorrowerEligibility: proposal('existingBorrowerEligibility', 'eligible', sourcesByRole('borrower_basis')),
  };
  const answers = Object.fromEntries(buildReviewChecks(issues).map(({ field }) => [field,
    candidates[field] || {
      outcome: 'no_proposal',
      reason: field === 'applicationEnd' && deadlines.length
        ? '公式ページと募集要領PDFの締切を同じ日付で確認できません。'
        : noProposalReasons[field] || '実際に取得した資料から根拠を確認できませんでした。',
    },
  ]));
  const result = validateIssueAnswers(input, issues, answers, new Map(input.sources.map(source => [source.id, source.id])));
  return {
    ...result,
    itemReviews: result.itemReviews.map(item => item.outcome === 'verified' ? { ...item, method: 'rule' } : item),
  };
}

function createReviewRecord(input, rulesOnly, { itemReviews = [], validated = rulesOnly, error, httpStatus, model, usage }) {
  const unresolved = new Set(validated.unresolvedFields);
  const issueByCheck = new Map(buildReviewChecks(rulesOnly.issues).map(({ field, issue }) => [field, issue.field]));
  const holds = itemReviews.filter(item => item.outcome === 'rejected' ||
    (item.outcome === 'no_proposal' && unresolved.has(issueByCheck.get(item.issueField))));
  if (error) {
    const reason = httpStatus === 401 || httpStatus === 403 ? '実APIの認証に失敗しました。サーバーのAPIキーと権限を確認してください。'
      : httpStatus === 429 ? '実APIの利用上限に達しました。利用状況を確認してください。'
      : Object.hasOwn(apiErrors, error) ? apiErrors[error] : '実APIがエラーを返したため、修正候補を確認できませんでした。';
    holds.unshift({ reason });
  }
  return {
    id: input.id,
    label: input.label,
    status: error ? 'blocked' : validated.status,
    previous: input.previous,
    collected: input.collected,
    rejectedCollectedFields: rulesOnly.unresolvedFields,
    candidate: validated.candidate,
    verifiedClaims: validated.verifiedClaims,
    itemReviews,
    api: usage || model || error ? { model: model ?? null, usage: usage ?? null } : null,
    holdReasons: holds.length || validated.status !== 'blocked' ? holds : [
      { reason: '必要な項目を根拠付きで確認できませんでした。' },
    ],
    sources: input.sources.filter(source => source.scope === input.scope).map(({ id, url, locator, text, revision }) =>
      ({ id, url, locator, text, revision })),
  };
}

function collectStageInputs(scenario) {
  if (!stageScenarios.includes(scenario)) throw new RangeError('Unknown review stage scenario');
  return collectionReviewCases.map(fixture => {
    const input = structuredClone(fixture);
    if (scenario === 'missing') input.sources = input.sources.filter(source => source.role !== 'loan_closure');
    return input;
  });
}

export function runCollectionReviewStage(scenario = 'missing') {
  const records = collectStageInputs(scenario).map(input => {
    const rulesOnly = rulesFor(input);
    const record = createReviewRecord(input, rulesOnly, prepareMock(input, rulesOnly.issues));
    const expected = collectionReviewCases.find(fixture => fixture.id === input.id).sources
      .filter(source => source.scope === input.scope).length;
    return { ...record, collection: { type: 'snapshot', received: record.sources.length, expected } };
  });
  return { scenario, records };
}

export async function runOfficialCollectionReviewStage(options) {
  const records = (await collectOfficialStage(options)).map(({ input, collection }) => {
    const rulesOnly = rulesFor(input);
    const record = createReviewRecord(input, rulesOnly, prepareOfficial(input, rulesOnly.issues));
    const failures = collection.documents.filter(document => document.status !== 'fetched');
    if (failures.length) {
      record.status = 'blocked';
      record.holdReasons = [
        ...failures.map(({ label, reason }) => ({ reason: label + '：' + reason })),
        ...record.holdReasons,
      ];
    }
    return { ...record, collection };
  });
  return { scenario: 'official', records };
}

export async function runLiveCollectionReviewStage(scenario, reviewCase) {
  const records = [];
  for (const input of collectStageInputs(scenario)) {
    const rulesOnly = rulesFor(input);
    let result;
    try {
      result = await reviewCase(input, rulesOnly.issues);
    } catch {
      result = { error: 'request_failed' };
    }
    records.push(createReviewRecord(input, rulesOnly, result));
  }
  const known = records.flatMap(record => record.api?.usage ? [record.api.usage] : []);
  return {
    scenario, records,
    costs: {
      measured: known.length,
      cases: records.length,
      knownUsd: Number(known.reduce((total, usage) => total + usage.estimatedUsd, 0).toFixed(9)),
      input: known.reduce((total, usage) => total + usage.input, 0),
      output: known.reduce((total, usage) => total + usage.output, 0),
    },
  };
}
