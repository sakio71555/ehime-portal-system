import { EHIME_MUNICIPALITIES, getApplicationStatus, getPurposeTagList } from '../src/portalHelpers.js';
import { PURPOSE_TAGS } from '../src/subsidyTags.js';

export const MAX_ID = 9223372036854775807n;
const SCAN_LIMIT = 200;
const states = new Map([
  ['open', '公募中'], ['closed', '受付終了'], ['upcoming', '予告'], ['unconfirmed', '要確認'],
]);
const stateCodes = new Map([...states].map(([code, label]) => [label, code]));
const evidenceFields = new Set([
  'title', 'summary', 'intake_kind', 'intake_start', 'intake_end', 'interest_period_text',
  'eligible_loan_principal_max_yen', 'grant_max_yen', 'grant_amount_text', 'grant_rate_text', 'eligibility_text',
  'eligible_expenses_text',
]);
const fields = [
  'public_id:id::text', 'title', 'organization', 'municipality', 'region_text', 'prefecture',
  'application_status', 'application_period_text', 'deadline', 'application_start_date', 'application_end_date',
  'purposes', 'tags', 'summary', 'official_url', 'fetched_at', 'source_evidence', 'grant_max_yen:amount_max_yen::text',
];
const searchKeys = new Set(['q', 'municipality', 'purpose', 'status', 'limit', 'cursor']);
const normalized = value => String(value || '').normalize('NFKC').toLowerCase();
const displayText = (value, limit) => typeof value === 'string'
  ? value.replace(/<[^>]*>/g, ' ').replace(/\s+/gu, ' ').trim().slice(0, limit) || null
  : null;

export class InvalidReadQuery extends Error {}

export function isPublicId(value) {
  return typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= MAX_ID;
}

export function parseSearchParams(params) {
  const used = new Set();
  for (const [key] of params) {
    if (!searchKeys.has(key) || used.has(key)) throw new InvalidReadQuery();
    used.add(key);
  }
  const q = normalized(params.get('q')).trim();
  const municipality = params.get('municipality');
  const purpose = params.get('purpose');
  const status = params.get('status');
  const cursor = params.get('cursor');
  const limitText = params.get('limit') ?? '20';
  if (q.length > 80 || /[\u0000-\u001f\u007f]/u.test(q) ||
      (params.has('q') && !q) ||
      (municipality !== null && !EHIME_MUNICIPALITIES.includes(municipality)) ||
      (purpose !== null && !PURPOSE_TAGS.includes(purpose)) ||
      (status !== null && !states.has(status)) ||
      (cursor !== null && !isPublicId(cursor)) ||
      !/^(?:[1-9]|[1-4]\d|50)$/.test(limitText)) throw new InvalidReadQuery();
  return { q, municipality, purpose, status, cursor, limit: Number(limitText) };
}

function safeUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function evidenceFor(row) {
  if (!Array.isArray(row.source_evidence)) return [];
  return row.source_evidence.slice(0, 60).flatMap(item => {
    if (!item || !evidenceFields.has(item.field)) return [];
    const url = safeUrl(item.url);
    const locator = displayText(item.locator, 300);
    return url && locator ? [{ field: item.field, url, locator }] : [];
  });
}

function documentedText(value, field, evidence, limit) {
  const refs = evidence.filter(ref => ref.field === field);
  const text = refs.length ? displayText(value, limit + 1) : null;
  return text && text.length <= limit ? { text, evidence: refs } : { text: null, evidence: [] };
}

function documentedYen(value, field, evidence) {
  const refs = evidence.filter(ref => ref.field === field);
  const valid = typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= MAX_ID;
  return valid && refs.length ? { value, evidence: refs } : { value: null, evidence: [] };
}

function project(row, now, evidence = evidenceFor(row)) {
  const hasEvidence = field => evidence.some(ref => ref.field === field);
  const statusVerified = hasEvidence('intake_kind')
    && (!row.application_start_date || hasEvidence('intake_start'))
    && (!row.application_end_date || hasEvidence('intake_end'));
  const status = statusVerified ? getApplicationStatus(row, now) : '要確認';
  const fetched = row.fetched_at ? new Date(row.fetched_at) : null;
  const sourceFetchedAt = fetched && Number.isFinite(fetched.getTime()) ? fetched.toISOString() : null;
  const recency = !sourceFetchedAt || fetched > now ? 'unknown'
    : now.getTime() - fetched.getTime() > 90 * 86_400_000 ? 'stale' : 'within_90_days';
  return {
    id: row.public_id,
    title: displayText(row.title, 400),
    organization: displayText(row.organization, 200),
    region: displayText(row.region_text || row.prefecture, 200),
    municipality: displayText(row.municipality, 40),
    status: stateCodes.get(status) ?? 'unconfirmed',
    statusLabel: status,
    statusVerified,
    applicationStart: hasEvidence('intake_start') ? (row.application_start_date ?? null) : null,
    applicationEnd: hasEvidence('intake_end') ? (row.application_end_date ?? null) : null,
    grantMaximumYen: hasEvidence('grant_max_yen') && /^\d{1,19}$/.test(row.grant_max_yen ?? '')
      ? row.grant_max_yen : null,
    officialUrl: safeUrl(row.official_url),
    sourceFetchedAt,
    sourceRecency: recency,
    evidenceAvailable: evidence.length > 0,
  };
}

export function createPublicSubsidyReader(client) {
  const fromPublic = (columns = fields) => client.from('portal_subsidies').select(columns.join(','));
  async function find(id, columns) {
    const { data, error } = await fromPublic(columns).eq('id', id).maybeSingle();
    if (error) throw error;
    return data;
  }

  return {
    async search(filters, now) {
      let query = fromPublic().order('id', { ascending: true }).limit(SCAN_LIMIT + 1);
      if (filters.cursor) query = query.gt('id', filters.cursor);
      if (filters.municipality) query = query.eq('municipality', filters.municipality);
      const { data, error } = await query;
      if (error) throw error;
      const items = [];
      let scanned = 0;
      while (scanned < Math.min(data.length, SCAN_LIMIT) && items.length < filters.limit) {
        const row = data[scanned++];
        if (filters.q && !normalized([row.title, row.organization, row.summary].join(' ')).includes(filters.q)) continue;
        if (filters.purpose && !getPurposeTagList(row).includes(filters.purpose)) continue;
        const item = project(row, now);
        if (filters.status && item.status !== filters.status) continue;
        items.push(item);
      }
      return { items, nextCursor: scanned < data.length ? data[scanned - 1].public_id : null };
    },
    async detail(id, now) {
      const row = await find(id, [
        ...fields, 'grant_rate_text:subsidy_rate_text', 'eligibility_text:target_entities',
        'eligible_expenses_text:target_expenses', 'eligible_loan_principal_max_yen::text', 'interest_period_text',
      ]);
      if (!row) return null;
      const evidence = evidenceFor(row);
      const rate = documentedText(row.grant_rate_text, 'grant_rate_text', evidence, 400);
      const eligibility = documentedText(row.eligibility_text, 'eligibility_text', evidence, 2000);
      const expenses = documentedText(row.eligible_expenses_text, 'eligible_expenses_text', evidence, 2000);
      const principal = documentedYen(row.eligible_loan_principal_max_yen, 'eligible_loan_principal_max_yen', evidence);
      const interestPeriod = documentedText(row.interest_period_text, 'interest_period_text', evidence, 400);
      return {
        ...project(row, now, evidence),
        summary: displayText(row.summary, 4000),
        grantRateText: rate.text,
        grantRateEvidence: rate.evidence,
        eligibilityText: eligibility.text,
        eligibilityEvidence: eligibility.evidence,
        eligibleExpensesText: expenses.text,
        eligibleExpensesEvidence: expenses.evidence,
        eligibleLoanPrincipalMaxYen: principal.value,
        eligibleLoanPrincipalEvidence: principal.evidence,
        interestPeriodText: interestPeriod.text,
        interestPeriodEvidence: interestPeriod.evidence,
      };
    },
    async evidence(id) {
      const row = await find(id);
      return row ? { id, officialUrl: safeUrl(row.official_url), evidence: evidenceFor(row) } : null;
    },
  };
}
