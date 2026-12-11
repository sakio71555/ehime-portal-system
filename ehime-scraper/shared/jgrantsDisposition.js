const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { triageJgrantsDraft } = require('./jgrantsTriage');

const evidenceFields = [
  'title', 'region_text', 'target_entities_arr', 'target_expenses_arr',
  'application_end_date', 'amount_text', 'subsidy_rate_text',
];
const jstDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo',
  year: 'numeric', month: '2-digit', day: '2-digit' });

function draftFingerprint(row) {
  const fields = [...evidenceFields, 'id', 'source_external_id', 'application_status',
    'application_start_date', 'application_end_at', 'official_url', 'source_url'];
  return createHash('sha256').update(JSON.stringify(fields.map(key => row[key] ?? null))).digest('hex');
}

function isOfficialEvidence(evidence) {
  if (typeof evidence?.locator !== 'string' || !evidence.locator.trim() ||
      typeof evidence?.excerpt !== 'string' || !evidence.excerpt.trim()) return false;
  try {
    const url = new URL(evidence.url);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

function publicationReasons(row, check, now) {
  if (check?.outcome !== 'verified' || check.fingerprint !== draftFingerprint(row)) {
    return ['この下書きと同じ版を対象にした公式資料の照合がありません。'];
  }
  if (check.intake !== 'new_application' || check.appliesToEhime !== true || row.application_status !== '公募中') {
    return ['愛媛県の事業者が新規申請できる公募と確認できません。'];
  }
  const verifiedAt = Date.parse(check.verifiedAt);
  const endAt = Date.parse(check.deadlineAt);
  if (!Number.isFinite(now) || !Number.isFinite(verifiedAt) || verifiedAt > now || now - verifiedAt > 86_400_000 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(row.application_start_date || '') ||
      row.application_start_date > jstDate.format(now) ||
      !/T\d{2}:\d{2}.*(?:Z|\+09:00)$/.test(check.deadlineAt || '') ||
      !Number.isFinite(endAt) || endAt <= now || jstDate.format(endAt) !== row.application_end_date ||
      (row.application_end_at && Date.parse(row.application_end_at) !== endAt)) {
    return ['直近の公式確認がないか、新規申請の締切時刻が一致しません。'];
  }
  const unsupported = evidenceFields.filter(key => {
    const proof = check.fields?.[key];
    const value = row[key];
    const present = Array.isArray(value) ? value.some(entry => typeof entry === 'string' && entry.trim())
      : typeof value === 'string' && Boolean(value.trim()) && !/^(不明|未定|要確認)$/.test(value.trim());
    return !present || !isOfficialEvidence(proof) || !isDeepStrictEqual(value, proof.value);
  });
  return unsupported.length ? [`根拠が不足・不一致: ${unsupported.join('、')}`] : [];
}

// officialCheck is produced by a trusted source verifier, never by submitted draft text.
function planJgrantsDisposition(row, { matches = [], triage, officialCheck, now = Date.now() } = {}) {
  if (row.crawl_status !== 'draft' || row.is_active !== false || !['jgrants', 'official'].includes(row.source_type)) {
    return { action: 'unchanged', reasons: ['公式資料を照合できる非公開下書きのみが対象です。'] };
  }
  const freshTriage = triageJgrantsDraft(row, matches);
  if (freshTriage.state === 'excluded') return { action: 'archive', reasons: [freshTriage.reason] };
  const routing = freshTriage.state === 'ready' ? triage : freshTriage;
  if (row.duplicate_of_id || row.duplicate_reason || routing?.state === 'duplicate') {
    return { action: 'hold', reasons: ['同名制度でも、公募回・手続きの同一性を確認するまで統合しません。'] };
  }
  if (row.admin_note || routing?.state === 'hold') {
    return { action: 'hold', reasons: [routing?.reason || '管理メモの確認が必要です。'] };
  }
  const reasons = publicationReasons(row, officialCheck, now);
  return reasons.length ? { action: 'hold', reasons } : { action: 'publish', reasons: [] };
}

module.exports = { draftFingerprint, planJgrantsDisposition };
