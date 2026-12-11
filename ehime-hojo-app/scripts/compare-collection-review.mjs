import { pathToFileURL } from 'node:url';
import reviewInbox from '../../ehime-scraper/shared/reviewInbox.js';
import { collectionReviewCases, mockCollectionReviewer } from './fixtures/collection-review.mjs';

const { normalizeDocument } = reviewInbox;
const fields = {
  applicationEnd: '申請期限',
  grantMaximumYen: '補助上限額（円）',
  eligibleLoanPrincipalMaxYen: '借入元本の上限（円）',
  interestPeriodText: '利子の計算期間',
  intakeKind: '受付区分',
};
const reclassifications = {
  applicationEnd: 'interestPeriodText',
  grantMaximumYen: 'eligibleLoanPrincipalMaxYen',
};
export const intakeSignalValues = {
  newBorrowerIntake: ['open', 'closed_target_loan'],
  existingBorrowerEligibility: ['eligible'],
};

export function reclassificationTarget(issue) {
  return issue.reason === 'field_mismatch' && Object.hasOwn(reclassifications, issue.field)
    ? reclassifications[issue.field] : undefined;
}
const reasons = {
  invalid_claim: '許可されていない項目または形式です',
  invalid_mock_response: 'モック応答の形式が不正です',
  mock_unavailable: 'モックレビューを実行できませんでした',
  duplicate_field: '同じ項目に複数の値が提案されました',
  missing_evidence: '根拠資料が不足しています',
  scope_mismatch: '制度・年度・募集枠が異なります',
  superseded_source: '現行の根拠ではありません（差し替え前など）',
  field_mismatch: '引用箇所はこの項目の根拠になりません',
  value_mismatch: '引用箇所からその値は確認できません',
  conflicting_evidence: '同じ項目に別の確認済み値があります',
};

export function lastDate(text) {
  const dates = [...text.matchAll(/(令和(\d+)|(\d{4}))年(\d{1,2})月(\d{1,2})日/g)];
  const last = dates.at(-1);
  if (!last) return null;
  const [, , reiwa, westernYear, month, day] = last;
  const iso = [westernYear || Number(reiwa) + 2018, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
  const date = new Date(iso);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

function matchesYen(text, value) {
  if (!/^[1-9]\d{0,18}$/.test(value)) return false;
  return [...text.matchAll(/(\d[\d,]*)\s*(万円|円)/g)].some(([, amount, unit]) =>
    BigInt(amount.replaceAll(',', '')) * (unit === '万円' ? 10000n : 1n) === BigInt(value));
}

function supportsBorrowerBasis(text) {
  return /対象融資を(?:金融機関から)?借り入れ[た、,]/.test(text);
}

function supportsLoanClosure(text) {
  const notice = /保証制度(?:の取扱い?)?は[、,]?\s*(令和\d+|\d{4})年\d{1,2}月\d{1,2}日(?:をもって|で)終了(?:しました|した)?(?=[。．.!！\n]|$)/;
  const match = text.match(notice);
  return Boolean(match && lastDate(match[0]));
}

export function extractInterestPeriod(text) {
  const normalized = normalizeDocument(text).replace(/年\s+(?=\d)/g, '年');
  const pattern = /(?<![\d年])(毎年)?\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*(?:から|[〜～~−–-])\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g;
  // A period containing an explicit year must not become a recurring month/day value.
  const matches = [...normalized.matchAll(pattern)].filter(match => {
    const prefix = normalized.slice(0, match.index).trimEnd();
    return !/(?:\d{4}|令和\d+)年$/.test(prefix);
  });
  if (matches.length !== 1) return null;
  const [, annual, startMonth, startDay, endMonth, endDay] = matches[0];
  const [m1, d1, m2, d2] = [startMonth, startDay, endMonth, endDay].map(Number);
  const valid = (month, day) => month >= 1 && month <= 12 &&
    day >= 1 && day <= new Date(Date.UTC(2000, month, 0)).getUTCDate();
  return valid(m1, d1) && valid(m2, d2) ? (annual || '') + m1 + '月' + d1 + '日から' + m2 + '月' + d2 + '日' : null;
}

function claimIssue(claim, input, sources, signalOnly = false) {
  if (!claim || !Object.hasOwn(signalOnly ? intakeSignalValues : fields, claim.field) ||
      Object.keys(claim).some(key => !['field', 'value', 'evidenceIds'].includes(key)) ||
      typeof claim.value !== 'string' || !claim.value.trim()) return 'invalid_claim';
  if (!Array.isArray(claim.evidenceIds) || !claim.evidenceIds.length ||
      new Set(claim.evidenceIds).size !== claim.evidenceIds.length ||
      claim.evidenceIds.some(id => !sources.has(id))) return 'missing_evidence';

  const evidence = claim.evidenceIds.map(id => sources.get(id));
  if (evidence.some(source => source.scope !== input.scope)) return 'scope_mismatch';
  if (evidence.some(source => source.revision !== 'current')) return 'superseded_source';

  const { field, value } = claim;
  const texts = evidence.map(source => normalizeDocument(source.text));
  if (field === 'existingBorrowerEligibility' || (field === 'newBorrowerIntake' && value === 'closed_target_loan')) {
    if (!intakeSignalValues[field].includes(value)) return 'value_mismatch';
    const existing = field === 'existingBorrowerEligibility';
    if (evidence.some(source => source.role !== (existing ? 'borrower_basis' : 'loan_closure'))) {
      return 'field_mismatch';
    }
    return texts.every(existing ? supportsBorrowerBasis : supportsLoanClosure) ? null : 'value_mismatch';
  }
  if (field === 'intakeKind' && value === 'existing_borrowers') {
    const roles = new Set(evidence.map(source => source.role));
    if (!roles.has('borrower_basis') || !roles.has('loan_closure')) return 'missing_evidence';
    if ([...roles].some(role => !['borrower_basis', 'loan_closure'].includes(role))) return 'field_mismatch';
    const supported = evidence.every((source, i) => (source.role === 'borrower_basis'
      ? supportsBorrowerBasis : supportsLoanClosure)(texts[i]));
    return supported ? null : 'value_mismatch';
  }

  const role = {
    applicationEnd: 'application_deadline',
    grantMaximumYen: 'grant_ceiling',
    eligibleLoanPrincipalMaxYen: 'loan_principal',
    interestPeriodText: 'interest_period',
    intakeKind: 'open_intake',
    newBorrowerIntake: 'open_intake',
  }[field];
  if (evidence.some(source => source.role !== role)) return 'field_mismatch';
  if (field === 'applicationEnd') {
    // The fixture excerpts are bounded to one deadline or an opening/closing date pair.
    if (!texts.every(text => lastDate(text) === value)) return 'value_mismatch';
    const conflicting = input.sources.some(source => source.scope === input.scope &&
      source.revision === 'current' && source.role === role &&
      lastDate(normalizeDocument(source.text)) !== value);
    return conflicting ? 'conflicting_evidence' : null;
  }
  if (field === 'interestPeriodText') {
    const period = extractInterestPeriod(value);
    if (period !== value || !texts.every(text => extractInterestPeriod(text) === period)) return 'value_mismatch';
    const conflicting = input.sources.some(source => source.scope === input.scope &&
      source.revision === 'current' && source.role === role && extractInterestPeriod(source.text) !== period);
    return conflicting ? 'conflicting_evidence' : null;
  }
  if (field === 'intakeKind' || field === 'newBorrowerIntake') {
    return value === 'open' && texts.every(text => /受付中|募集中/.test(text) &&
      !/終了|ではない/.test(text)) ? null : 'value_mismatch';
  }
  return texts.every(text => matchesYen(text, value)) ? null : 'value_mismatch';
}

export function checkIntakeSignal(input, claim) {
  return claimIssue(claim, input, new Map(input.sources.map(source => [source.id, source])), true);
}

export function ruleIntakeEvidence(input, value) {
  const role = value === 'closed_target_loan' ? 'loan_closure' : 'open_intake';
  return input.sources.filter(({ id, role: sourceRole }) => sourceRole === role &&
    !checkIntakeSignal(input, { field: 'newBorrowerIntake', value, evidenceIds: [id] })).map(source => source.id);
}

export function ruleInterestPeriod(input, issue) {
  const sources = issue.evidenceIds.map(id => input.sources.find(source => source.id === id))
    .filter(source => source?.role === 'interest_period' && source.scope === input.scope && source.revision === 'current');
  if (!sources.length) return null;
  const proposal = {
    field: 'interestPeriodText',
    value: extractInterestPeriod(sources[0].text),
    evidenceIds: sources.map(source => source.id),
  };
  return !claimIssue(proposal, input, new Map(input.sources.map(source => [source.id, source]))) ? proposal : null;
}

function preview(accepted, issues, unresolved, sources, proposalIssues = []) {
  const candidate = Object.fromEntries(Object.keys(fields).map(field => [field, accepted.get(field)?.value ?? null]));
  return {
    status: unresolved.length || proposalIssues.length ? 'blocked' : 'human_review',
    autoPublish: false,
    candidate,
    verifiedClaims: [...accepted.values()].map(({ field, value, evidenceIds }) => ({
      field, value, evidence: evidenceIds.map(id => {
        const { url, locator } = sources.get(id);
        return { id, url, locator };
      }),
    })),
    issues,
    unresolvedFields: [...new Set(unresolved.map(issue => issue.field))],
    proposalIssues,
  };
}

export function compareCollectionReview(input, reviewer = mockCollectionReviewer) {
  const sources = new Map(input.sources.map(source => [source.id, source]));
  const checked = new Map();
  const issues = [];
  const collectedFields = input.collected.map(claim => claim?.field);
  for (const claim of input.collected) {
    let reason = claimIssue(claim, input, sources);
    if (!reason && collectedFields.filter(field => field === claim.field).length > 1) reason = 'duplicate_field';
    if (reason) issues.push({ ...claim, reason });
    else checked.set(claim.field, claim);
  }

  const repaired = new Map(checked);
  const proposalIssues = [];
  let response;
  try {
    response = reviewer(structuredClone(input));
  } catch {
    proposalIssues.push({ reason: 'mock_unavailable' });
  }
  if (!proposalIssues.length) {
    if (!response || !Array.isArray(response.proposals) || Object.keys(response).length !== 1) {
      proposalIssues.push({ reason: 'invalid_mock_response' });
    } else {
      const proposedFields = response.proposals.map(claim => claim?.field);
      for (const claim of response.proposals) {
        const field = claim?.field;
        let reason = claimIssue(claim, input, sources);
        if (!reason && proposedFields.filter(item => item === field).length > 1) reason = 'duplicate_field';
        if (!reason && checked.has(field) && checked.get(field).value !== claim.value) reason = 'conflicting_evidence';
        if (reason) proposalIssues.push({ field, reason });
        else repaired.set(field, claim);
      }
    }
  }

  const unresolved = issues.filter(issue => {
    if (issue.reason === 'duplicate_field') return true;
    if (repaired.has(issue.field)) return false;
    const correction = repaired.get(reclassificationTarget(issue));
    return !correction?.evidenceIds.some(id => issue.evidenceIds.includes(id));
  });
  return {
    id: input.id,
    label: input.label,
    previous: { ...input.previous },
    rulesOnly: preview(checked, issues, issues, sources),
    withMockReview: preview(repaired, issues, unresolved, sources, proposalIssues),
  };
}

function formatValue(value) {
  if (value === 'existing_borrowers') return '対象融資をすでに利用した事業者向け（公募中ではない）';
  return value === null ? '未確認・未設定' : value;
}

function printReport(results) {
  console.log('収集レビューのモック比較（外部API・DB接続・公開処理なし）');
  for (const result of results) {
    console.log('\n' + result.label);
    for (const [label, mode] of [['ルールのみ', result.rulesOnly], ['ルール＋モックAI', result.withMockReview]]) {
      console.log('  ' + label + ': ' + (mode.status === 'blocked' ? '保留' : '人の確認待ち'));
      const activeIssues = mode === result.rulesOnly ? mode.issues :
        mode.issues.filter(issue => mode.unresolvedFields.includes(issue.field));
      for (const issue of [...activeIssues, ...mode.proposalIssues]) {
        const value = issue.value === undefined ? '' : ' [' + formatValue(issue.value) + ']';
        console.log('    ' + (fields[issue.field] || 'モックレビュー') + value + ': ' + reasons[issue.reason]);
      }
      for (const { field, value, evidence } of mode.verifiedClaims) {
        console.log('    ' + fields[field] + ': ' + formatValue(value));
        for (const { url, locator } of evidence) console.log('      ' + locator + ' | ' + url);
      }
      if (mode.candidate.grantMaximumYen === null && result.id === 'matsuno-interest') {
        console.log('    補助上限額: 未確認・未設定');
      }
      if (mode.candidate.applicationEnd === null && result.id === 'matsuno-interest') {
        console.log('    申請期限: 未確認・未設定');
      }
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--json')) {
    console.error('使い方: node scripts/compare-collection-review.mjs [--json]');
    process.exitCode = 1;
  } else {
    const results = collectionReviewCases.map(input => compareCollectionReview(input));
    if (args[0] === '--json') console.log(JSON.stringify(results, null, 2));
    else printReport(results);
  }
}
