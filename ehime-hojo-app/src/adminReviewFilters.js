export const OUT_OF_REGION_PUBLISH_MESSAGE = '地域外と判定されたため公開できません。公式情報で愛媛県が対象と確認できた場合に限り、管理メモの地域外判定を修正してください。';

export function isOutOfRegionDraft(item) {
  return item?.admin_note?.trimStart().startsWith('[Jグランツ自動仕分け:地域外]') ?? false;
}

export function draftReviewState(item) {
  if (isOutOfRegionDraft(item)) return 'out-of-region';
  if (item?.duplicate_of_id || item?.duplicate_reason?.trim()) return 'duplicates';
  if (item?.admin_note?.trim()) return 'held';
  return 'unchecked';
}

export function readAdminDataView(search) {
  const params = new URLSearchParams(search);
  const requested = params.get('view');
  const tab = ['archived', 'published', 'excluded'].includes(requested) ? requested : 'drafts';
  const filter = params.get('review');
  const review = tab !== 'excluded' && (filter === 'duplicates' || filter === 'held' ||
    (tab === 'drafts' && ['unchecked', 'out-of-region'].includes(filter)))
    ? filter : 'all';
  const id = params.get('subsidy');
  return { tab, review, subsidyId: /^[1-9]\d{0,15}$/.test(id || '') && Number.isSafeInteger(Number(id)) ? id : null };
}

export function recentUnreviewedSources(rows, limit = 8) {
  const seen = new Set();
  const items = [];
  for (const row of rows) {
    const key = JSON.stringify([row.subsidy_id, row.kind, row.source_url]);
    if (seen.has(key)) continue;
    seen.add(key);
    if (row.state === 'pending' && !row.reviewed_at) items.push(row);
    if (items.length === limit) break;
  }
  return items;
}
