import assert from 'node:assert/strict';
import test from 'node:test';
import { cityLinks } from '../src/directory.js';
import { EHIME_MUNICIPALITIES } from '../src/portalHelpers.js';
import { audience, filterItemsForLanding, matchesCity } from '../src/landingSelection.js';
import { columnGuidance, editorialColumn, readingNotes } from '../src/columnGuidance.js';
import { STATIC_ROUTES } from './generate-sitemap.mjs';

const select = (slug, ...items) => filterItemsForLanding(items, { slug }, 'feature');
test('all 20 municipalities have unique official and indexable destinations', () => {
  assert.deepEqual(new Set(cityLinks.map(c => c.label)), new Set(EHIME_MUNICIPALITIES));
  assert.equal(new Set(cityLinks.map(c => c.to)).size, 20);
  assert.equal(new Set(cityLinks.map(c => new URL(c.official).hostname)).size, 20);
  for (const c of cityLinks) assert.equal(STATIC_ROUTES.filter(r => r.path === c.to).length, 1);
  assert.equal(matchesCity({ municipality: '松野町', summary: '松山市', title: '松山市の例' }, '松山市'), false);
  assert.equal(matchesCity({ municipality: '松野町' }, '松野町'), true);
});

test('family benefits distinguish applicants, businesses and contributions', () => {
  const benefit = {title:'非課税世帯向け給付金', target_entities:'世帯'};
  assert.deepEqual(select('benefits', benefit, {title:'物価高騰対応支援金', target_entities:'個人事業主'},
    {title:'子ども・子育て支援金制度'}, {title:'子育て世帯住宅改修補助金'},
    {title:'設備投資補助金', tags:['給付金']}), [benefit]);
  assert.equal(audience({ title:'子育て支援型共同住宅の整備', target_entities:'子育て世帯向け物件を改修する者'}), 'other');
  assert.equal(audience({ title:'創業支援', target_entities:'個人又は法人'}), 'business');
});

test('sector matches require specific evidence; a shared keyword or industry tag is insufficient', () => {
  const unrelated = {title:'重要鉱物の供給網強化', industries:['美容業'], tags:['設備投資'], summary:'中小企業向け'};
  const salon = {title:'店舗支援', target_entities_arr:['美容室']};
  assert.deepEqual(select('beauty-salon', unrelated, salon), [salon]);
  assert.deepEqual(select('tourism', unrelated, salon), []);
  assert.deepEqual(select('ai', {title:'TRAINING', tags:['AI']}), []);
  const expense = {title:'事業転換',target_expenses:'展示会出展料'};
  assert.deepEqual(select('sales-channel', expense), [expense]);
});

test('reading notes have live route definitions and never override subsequent edits', () => {
  assert.equal(readingNotes.size, 27);
  for (const slug of readingNotes.keys()) {
    const {url,path} = columnGuidance(slug);
    assert.match(url, /^https:\/\//);
    assert.ok(STATIC_ROUTES.some(r=>r.path === path) || /^\/subsidy\/\d+$/.test(path));
  }
  const revised = {slug:'ehime-industrial-waste-subsidy',content:'再編集された本文'};
  assert.equal(editorialColumn(revised), revised);
  assert.equal(columnGuidance('future-column'), null);
})
