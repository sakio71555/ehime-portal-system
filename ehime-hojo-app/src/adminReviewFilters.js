export function draftReviewState(item) {
  if (item?.duplicate_of_id || item?.duplicate_reason?.trim()) return 'duplicates';
  if (item?.admin_note?.trim()) return 'held';
  return 'unchecked';
}

export function readAdminDataView(search) {
  const params = new URLSearchParams(search);
  const requested = params.get('view');
  const tab = requested === 'archived' || requested === 'published' ? requested : 'drafts';
  const filter = params.get('review');
  const review = filter === 'duplicates' || filter === 'held' || (filter === 'unchecked' && tab === 'drafts')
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
