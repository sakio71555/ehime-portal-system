// Offline editorial snapshot. Importing this module never connects to the database.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { columnGuidance } from '../src/columnGuidance.js';

const articles = JSON.parse(readFileSync(new URL('./data/columns-20261212.json', import.meta.url), 'utf8'));

function escape(text) {
  assert.ok(typeof text === 'string' && text.trim());
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function sectionHtml([heading, ...blocks]) {
  const html = ['<h2>' + escape(heading) + '</h2>'];
  // Consecutive rows form a table. A paragraph closes it.
  for (let i = 0; i < blocks.length;) {
    const block = blocks[i++];
    if (!Array.isArray(block)) {
      html.push('<p>' + escape(block) + '</p>');
      continue;
    }
    assert.ok(block.length >= 2 && Array.isArray(blocks[i]), heading);
    html.push('<table><thead><tr><th>' + block.map(escape).join('</th><th>') + '</th></tr></thead><tbody>');
    while (Array.isArray(blocks[i])) {
      const row = blocks[i++];
      assert.equal(row.length, block.length, heading);
      html.push('<tr><td>' + row.map(escape).join('</td><td>') + '</td></tr>');
    }
    html.push('</tbody></table>');
  }
  return html.join('\n');
}

export const correctedColumns = Object.entries(articles).map(([slug, { title, lead, sections, sources }]) => {
  const related = columnGuidance(slug);
  assert.ok(related && sources.length && sections.length >= 2, slug);
  const citations = sources.map(([label, href]) => {
    assert.equal(new URL(href).protocol, 'https:');
    return '<li><a href="' + escape(href) + '">' + escape(label) + '</a></li>';
  });
  const content = [
    '<p>' + escape(lead) + '</p>',
    ...sections.map(sectionHtml),
    '<h2>参照資料</h2>',
    '<p>資料照合日：2026-12-12</p>',
    '<ul>', ...citations, '</ul>',
    '<p>関連情報：<a href="' + escape(related.path) + '">' + escape(related.label) + '</a></p>',
  ].join('\n');
  return { slug, title, seo_title: title, meta_description: lead, content };
});
