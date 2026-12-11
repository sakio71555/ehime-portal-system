import assert from 'node:assert/strict';
import { createPublicSubsidyReader } from '../../server/public-subsidy-reader.mjs';

export function createFixtureSubsidyReader(rows) {
  return createPublicSubsidyReader({
    from(table) {
      assert.equal(table, 'portal_subsidies');
      let result = rows;
      return {
        select(columns) { assert.doesNotMatch(columns, /admin_note|\*/); return this; },
        order(column, options) {
          assert.equal(column, 'id');
          assert.equal(options.ascending, true);
          result = [...result].sort((a, b) => (BigInt(a.public_id) > BigInt(b.public_id)) - (BigInt(a.public_id) < BigInt(b.public_id)));
          return this;
        },
        limit(count) { this.maxCount = count; return this; },
        eq(column, value) {
          result = result.filter(row => row[column === 'id' ? 'public_id' : column] === value);
          return this;
        },
        gt(column, value) {
          assert.equal(column, 'id');
          result = result.filter(row => BigInt(row.public_id) > BigInt(value));
          return this;
        },
        maybeSingle() { return { data: result[0] ?? null }; },
        then(resolve) { resolve({ data: result.slice(0, this.maxCount) }); },
      };
    },
  });
}
