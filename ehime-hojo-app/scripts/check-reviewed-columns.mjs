import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { correctedColumns } from './reviewed-columns-20261212.mjs';
import { STATIC_SEO_COLUMNS } from '../src/staticSeoColumns.js';

// Build the server renderer before running locally. --live only reads public URLs.
const live = process.argv.includes('--live');
const site = 'https://ehime-hojokin.jp';
const rows = [...correctedColumns, ...STATIC_SEO_COLUMNS];
assert.equal(correctedColumns.length, 27);
assert.equal(new Set(rows.map(row => row.slug)).size, rows.length);
const { window } = new JSDOM();
globalThis.DOMParser = window.DOMParser;
globalThis.Node = window.Node;
const render = live ? null : (await import('../.delivery.local/render.mjs')).render;
const expected = {
  'uwajima-competitive-strengthening-subsidy': '工業用水道料金',
  'haccp-hard-business-2024': '2026年5月1日17時',
  'adobe-creative-cloud-pro-hojokin-designer': '令和8年度改定',
  'ehime-childcare-support-guide': '拠出',
  'shokibo-jizokuka-hojo-2024': '上限250万円',
  'ehime-startup-subsidies': '12月28日',
};
for (const row of rows) {
  const path = '/column/' + row.slug;
  const url = site + path;
  let html;
  if (live) {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20000) });
    assert.equal(response.status, 200, path);
    html = await response.text();
  } else {
    html = render({ columns: correctedColumns.includes(row) ? [row] : [] }, path, { css: [], js: '/test.js' });
  }
  const doc = new window.DOMParser().parseFromString(html, 'text/html');
  const body = doc.querySelector('.column-content');
  assert.ok(body, path);
  assert.equal(doc.querySelector('h1')?.textContent.trim(), row.title, path);
  assert.equal(doc.querySelector('link[rel=canonical]')?.href, url, path);
  assert.equal(doc.querySelector('meta[name=description]')?.content, row.meta_description, path);
  assert.doesNotMatch(doc.querySelector('meta[name=robots]')?.content ?? '', /noindex/);
  const raw = JSDOM.fragment(row.content);
  const normalize = node => node.textContent.replace(/\s+/g, '');
  assert.equal(normalize(body), normalize(raw), path);
  assert.ok(body.querySelector('a[href^="https://"]'), path);
  const links = node => [...node.querySelectorAll('a')].map(a => a.getAttribute('href'));
  assert.deepEqual(links(body), links(raw), path);
  assert.ok(doc.body.textContent.includes('記事更新日: 2026/12/12'), path);
  assert.ok(body.textContent.includes(expected[row.slug] ?? ''), path);
  assert.doesNotMatch(body.textContent, /DL06-0006053|DL04-0016440|93,600円|構造化済みの申請期間|undefined/);
  if (row.slug === 'haccp-hard-business-2024') assert.doesNotMatch(body.textContent, /研究部会|500千円/);
  if (row.slug === 'uwajima-competitive-strengthening-subsidy') assert.doesNotMatch(doc.body.textContent, /出展料と旅費/);
  console.log('OK', path);
}
console.log(live ? 'live' : 'local', rows.length, 'columns checked');
