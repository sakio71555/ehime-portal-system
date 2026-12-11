import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildDisplaySubsidy } from '../src/utils/subsidyDetailFormatter.js';

const dates = {
  application_start_date: '2026-12-11',
  application_end_date: '2027-02-08',
  application_end_at: '2027-02-08T07:00:00Z',
};
const display = (application_period_text, fields = dates) =>
  buildDisplaySubsidy({ subsidy: { ...fields, application_period_text } }).applicationPeriod;

test('preserves an explicit, matching application cutoff on the public detail', () => {
  for (const value of [
    '2026年12月11日から2027年2月8日16:00まで',
    '2026年12月11日 〜 2027年02月08日１６時まで（日本時間）',
    '2027年2月8日16時0分まで',
  ]) {
    assert.equal(display(value), '2026年12月11日から2027年2月8日 16:00まで');
  }
  assert.equal(display('2027年2月8日16:00まで', { application_end_date: '2027-02-08' }),
    '2027年2月8日 16:00まで');
});

test('does not add a time from an unrelated note, conflicting dates or stored timestamp alone', () => {
  for (const value of [
    undefined,
    '2026年12月11日から2027年2月8日まで',
    '2026年12月11日から2027年2月9日16:00まで',
    '2026年12月12日から2027年2月8日16:00まで',
    '2027年2月8日24:00まで',
    '利子の計算期間：2026年12月11日から2027年2月8日16:00まで',
  ]) {
    assert.equal(display(value), '2026年12月11日から2027年2月8日まで');
  }
  assert.equal(display('随時受付', {}), '随時受付');
});
