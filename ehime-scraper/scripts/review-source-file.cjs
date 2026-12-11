const { readFile, stat } = require('node:fs/promises');
const cheerio = require('cheerio');
const { PDFParse } = require('pdf-parse');
const { createSupabaseClient } = require('../shared/supabase');
const { normalizeDocument, hash, observeOfficialDocument } = require('../shared/reviewInbox');

async function extract(file, kind) {
  const info = await stat(file);
  if (!info.isFile() || info.size > 15 * 1024 * 1024) throw new Error('資料は15 MB以下の通常ファイルを指定してください。');
  const bytes = await readFile(file);
  if (kind === 'pdf') {
    const parser = new PDFParse({ data: bytes });
    try { return (await parser.getText()).text; } finally { await parser.destroy(); }
  }
  if (kind === 'html') {
    const $ = cheerio.load(bytes.toString('utf8'));
    $('script,style,nav,footer,header,iframe,noscript').remove();
    const main = $('main').first();
    return (main.length ? main : $('body')).text();
  }
  return bytes.toString('utf8');
}

async function main() {
  const [id, sourceUrl, kind, file, flag] = process.argv.slice(2);
  if (!/^[1-9]\d*$/.test(id) || !['html', 'pdf', 'text'].includes(kind) || !file ||
      !sourceUrl || new URL(sourceUrl).protocol !== 'https:' || (flag && flag !== '--save')) {
    throw new Error('Usage: node scripts/review-source-file.cjs <subsidy-id> <https-source-url> <html|pdf|text> <file> [--save]');
  }
  const url = new URL(sourceUrl);
  if (url.username || url.password) throw new Error('認証情報付きのURLは指定できません。');
  url.hash = '';
  const text = normalizeDocument(await extract(file, kind));
  if (!text) throw new Error('テキストが取得できません。画像PDFの場合は確認済みの文字起こしを指定してください。');
  if (!flag) {
    console.log(JSON.stringify({ mode: 'dry-run', sha256: hash(text), characters: text.length }));
    return;
  }
  // Saving requires explicitly provided Supabase credentials; no dotenv autoload.
  const client = createSupabaseClient({ requireServiceKey: true });
  console.log(await observeOfficialDocument(client, {
    subsidyId: id, sourceUrl: url.href, text, kindLabel: kind === 'pdf' ? 'PDF' : '公式資料',
  }));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
