import assert from 'node:assert/strict';
import test from 'node:test';
import { draftReviewState, readAdminDataView, recentUnreviewedSources } from '../src/adminReviewFilters.js';

test('records with only a management note are held, not duplicates', () => {
  assert.equal(draftReviewState({ admin_note: '本文と要綱の照合待ち' }), 'held');
  assert.equal(draftReviewState({ admin_note: '重複', duplicate_of_id: 27 }), 'duplicates');
  assert.equal(draftReviewState({ duplicate_reason: '同一公募' }), 'duplicates');
  assert.equal(draftReviewState({ admin_note: ' ' }), 'unchecked');
});

test('only supported initial views, review filters and numerical IDs are accepted', () => {
  assert.deepEqual(readAdminDataView('?view=archived&review=unchecked&subsidy=42'), {
    tab: 'archived', review: 'all', subsidyId: '42',
  });
  assert.deepEqual(readAdminDataView('?view=drafts&review=held&subsidy=42x'), {
    tab: 'drafts', review: 'held', subsidyId: null,
  });
  assert.equal(readAdminDataView('?subsidy=9999999999999999').subsidyId, null);
});

test('only the latest unreviewed candidate for each source can appear', () => {
  const source = (id, subsidyId, state, reviewed_at) => ({
    id, subsidy_id: subsidyId, state, reviewed_at, kind: 'jgrants', source_url: 'https://example.test/doc',
  });
  const rows = [
    source(6, 1, 'pending', '2026-12-11'),
    source(5, 2, 'baseline', null),
    source(4, 3, 'pending', null),
    source(3, 1, 'pending', null),
    source(2, 2, 'pending', null),
    source(1, 3, 'pending', null),
  ];
  assert.deepEqual(recentUnreviewedSources(rows).map(item => item.id), [4]);
});
