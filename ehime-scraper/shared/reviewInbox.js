const { createHash } = require('node:crypto');

const JGRANTS_REVIEW_FIELDS = [
  'title', 'organization', 'region_text', 'application_status',
  'application_start_date', 'application_end_date', 'application_period_text',
  'amount_max_yen', 'amount_text', 'subsidy_rate_text',
  'target_entities_arr', 'target_expenses_arr', 'official_url', 'summary',
];

const hash = value => createHash('sha256').update(value).digest('hex');
const stableValue = value => Array.isArray(value)
  ? [...new Set(value.map(entry => String(entry).trim()).filter(Boolean))].sort()
  : typeof value === 'string' ? value.trim() || null : value ?? null;

function compareJgrantsFields(existing, row) {
  const previous = {};
  const candidate = {};
  for (const field of JGRANTS_REVIEW_FIELDS) {
    if (!Object.hasOwn(row, field)) continue;
    const before = stableValue(existing[field]);
    const after = stableValue(row[field]);
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      previous[field] = before;
      candidate[field] = after;
    }
  }
  return { previous, candidate };
}

async function latestReview(client, { subsidyId, sourceUrl, kind }) {
  const { data, error } = await client.from('subsidy_review_inbox')
    .select('sha256,candidate,state')
    .eq('subsidy_id', subsidyId).eq('source_url', sourceUrl).eq('kind', kind)
    .order('id', { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(`差分履歴の読取に失敗しました: ${error.message}`);
  return data;
}

async function recordReview(client, { subsidyId, sourceUrl, kind, sha256, state, previous, candidate }) {
  const { error } = await client.from('subsidy_review_inbox').insert({
    subsidy_id: subsidyId, source_url: sourceUrl, kind, sha256, state, previous, candidate,
  });
  if (error) throw new Error(`差分候補の保存に失敗しました: ${error.message}`);
}

async function queueJgrantsReview(client, existing, row) {
  const { previous, candidate } = compareJgrantsFields(existing, row);
  const identity = { subsidyId: existing.id, sourceUrl: row.source_url || row.official_url, kind: 'jgrants' };
  const sha256 = hash(JSON.stringify({ previous, candidate }));
  const latest = await latestReview(client, identity);
  if (latest?.sha256 === sha256 || (!latest && !Object.keys(candidate).length)) return 'unchanged';
  const state = Object.keys(candidate).length ? 'pending' : 'baseline';
  await recordReview(client, { ...identity, sha256, state, previous, candidate });
  return state === 'pending' ? 'review_pending' : 'unchanged';
}

function normalizeDocument(text) {
  return String(text || '').normalize('NFKC').split(/\r?\n/)
    .map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

function changedLines(before, after) {
  const diff = (a, b) => {
    const existing = new Set(b.split('\n'));
    return [...new Set(a.split('\n'))].filter(line => line && !existing.has(line))
      .slice(0, 12).map(line => line.slice(0, 600));
  };
  return { removed: diff(before, after), added: diff(after, before) };
}

async function observeOfficialDocument(client, { subsidyId, sourceUrl, text, kindLabel, fileSha256 }) {
  const normalized = normalizeDocument(text);
  if (!normalized && !fileSha256) return 'unreadable';
  const identity = { subsidyId, sourceUrl, kind: 'official_document' };
  const sha256 = fileSha256 || hash(normalized);
  const latest = await latestReview(client, identity);
  if (latest?.sha256 === sha256) return 'unchanged';
  const trackedText = normalized.slice(0, 180_000);
  const diff = changedLines(latest?.candidate?.trackedText || '', trackedText);
  await recordReview(client, {
    ...identity, sha256, state: latest ? 'pending' : 'baseline',
    previous: { excerpts: latest ? diff.removed : [] },
    candidate: { kindLabel, excerpts: latest && normalized ? diff.added : [], trackedText,
      textUnreadable: !normalized,
      textTruncated: trackedText.length < normalized.length },
  });
  return latest ? 'review_pending' : 'baseline';
}

async function observeKnownOfficialUrl(client, { url, parentUrl, text, isPdf, fileSha256 }) {
  if ((!text?.trim() && !fileSha256) || !url.startsWith('https://')) return [];
  const urls = [url];
  if (isPdf && parentUrl?.startsWith('https://') && new URL(url).origin === new URL(parentUrl).origin) {
    urls.push(parentUrl);
  }
  const rows = new Map();
  for (const column of ['official_url', 'source_url']) {
    const result = await client.from('subsidies').select('id').in(column, urls).limit(50);
    if (result.error) throw new Error(`制度の照合に失敗しました: ${result.error.message}`);
    for (const row of result.data) rows.set(row.id, row);
  }
  for (const { id } of rows.values()) {
    await observeOfficialDocument(client, {
      subsidyId: id, sourceUrl: url, text, fileSha256, kindLabel: isPdf ? 'PDF' : '公式ページ',
    });
  }
  return [...rows.keys()];
}

function selectGuidelines(pageUrl, links, approvedHosts, max = 3) {
  const page = new URL(pageUrl);
  if (page.protocol !== 'https:' || !approvedHosts.has(page.hostname)) return [];
  const urls = new Set();
  for (const { url, text } of links) {
    if (!/募集要項|公募要領|募集要領|交付要綱|実施要領|交付要領/.test(text || '')) continue;
    try {
      const pdf = new URL(url, page);
      if (pdf.origin !== page.origin || pdf.username || pdf.password || !/\.pdf$/i.test(pdf.pathname)) continue;
      pdf.hash = '';
      urls.add(pdf.href);
      if (urls.size >= max) break;
    } catch { /* Ignore invalid document links. */ }
  }
  return [...urls];
}

module.exports = {
  JGRANTS_REVIEW_FIELDS, compareJgrantsFields, hash, latestReview, recordReview, queueJgrantsReview,
  normalizeDocument, changedLines, observeOfficialDocument, observeKnownOfficialUrl, selectGuidelines,
};
