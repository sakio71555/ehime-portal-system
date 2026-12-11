import { runOfficialCollectionReviewStage } from '../scripts/collection-review-stage.mjs';
import { lastDate } from '../scripts/compare-collection-review.mjs';

const scope = new Map([[852, 'imabari-extension'], [1108, 'matsuno-interest']]);

export async function buildCollectionSubmission({ target, actor, parent, note, guidance }, collect = runOfficialCollectionReviewStage) {
  const caseId = scope.get(target);
  if (!caseId || (parent !== null && (!Number.isSafeInteger(parent) || parent < 1)) ||
    (parent !== null && (typeof note !== 'string' || !note.trim() || note.length > 500)) ||
    (parent === null && (note !== null || guidance)) || typeof guidance !== 'boolean') {
    throw Object.assign(new Error('制度または修正の指定を確認してください。'), { statusCode: 400 });
  }

  const { records } = await collect({ caseId });
  const record = records.find(row => row.id === caseId);
  if (!record) throw new Error('Collection result missing');
  const issue = record.holdReasons.map(({ reason }) => reason.slice(0, 240));
  const { candidate, collection } = record;
  const sourceDocs = new Map(collection.documents.map(doc => [doc.url, doc]));
  const fetchedAt = new Date().toISOString();
  const sourceRef = (field, source, kind) => {
    const doc = sourceDocs.get(source.url);
    if (!doc?.sha256) return null;
    return { field, url: source.url, kind, sha256: doc.sha256, fetched_at: fetchedAt,
      locator: source.locator, excerpt: source.text.slice(0, 900) };
  };
  const fresh = [];
  const from = (role, field, kind) => {
    for (const source of record.sources.filter(row => row.id && role.includes(row.id))) {
      const ref = sourceRef(field, source, kind || (new URL(source.url).pathname.endsWith('.pdf') ? 'guideline' : 'official_page'));
      if (ref) fresh.push(ref);
    }
  };
  let observed;
  if (target === 852) {
    const additional = collection.additional || [];
    const shared = Boolean(candidate.applicationEnd && additional.length === 2 &&
      additional.every(source => lastDate(source.text.normalize('NFKC')) === candidate.applicationEnd));
    observed = { intake_end: candidate.applicationEnd, both_rounds: shared };
    if (!shared) issue.push('本番の制度ページは両募集枠を扱うため、両枠の締切が公式ページとPDFで一致するまで保留します。');
    from(['imabari-notice', 'imabari-pdf'], 'intake_end');
    from(['imabari-notice'], 'summary');
    for (const source of additional) {
      const ref = sourceRef('intake_end', source, new URL(source.url).pathname.endsWith('.pdf') ? 'guideline' : 'official_page');
      if (ref) fresh.push(ref);
    }
  } else {
    observed = {
      intake_kind: candidate.intakeKind,
      eligible_loan_principal_max_yen: candidate.eligibleLoanPrincipalMaxYen,
      interest_period_text: candidate.interestPeriodText,
    };
    from(['matsuno-principal'], 'eligible_loan_principal_max_yen');
    from(['matsuno-period'], 'interest_period_text');
    from(['matsuno-closure'], 'intake_kind', 'notice');
    from(['matsuno-borrowers'], 'summary');
  }
  if (record.status !== 'human_review' && !issue.length) issue.push('公式資料の根拠を確認できませんでした。');
  return {
    target, actor, parent, note: note?.trim() ?? null, guidance,
    observed, fresh_sources: fresh, issues: [...new Set(issue)],
  };
}
