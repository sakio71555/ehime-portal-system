import { JSDOM } from 'jsdom';
import { readFile } from 'node:fs/promises';
import { STATIC_ROUTES } from './generate-sitemap.mjs';
import { isItemOpen } from '../src/portalHelpers.js';
import { PAGE_SIZE } from '../src/directory.js';

const routes = new Set(STATIC_ROUTES.map(r => r.path));
async function all(query) {
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await query().order('id', { ascending:false }).range(offset, offset + 499);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 500) return rows;
  }
}

export async function createPages(db, index) {
  const { window } = new JSDOM(await readFile(index, 'utf8'));
  globalThis.DOMParser = window.DOMParser;
  globalThis.Node = window.Node;
  const doc = window.document;
  const assets = { embed:true, js:doc.querySelector('script[type=module]').getAttribute('src'),
    css:[...doc.querySelectorAll('link[rel=stylesheet]')].map(node => node.getAttribute('href')) };
  const { render, publicRow } = await import('../.delivery.local/render.mjs');
  // Only lists are cached. Resolve detail URLs against public views on every request.
  let pending, expires = 0;
  const lists = () => {
    if (!pending || Date.now() >= expires) {
      expires = Date.now() + 60000;
      pending = Promise.all([
        all(() => db.from('portal_subsidies').select('*').order('fetched_at', {ascending:false})),
        all(() => db.from('portal_columns').select('id,title,slug,category,thumbnail_url,thumbnail_text,meta_description,published_at,created_at')
          .not('slug','is',null).neq('slug','').order('published_at',{ascending:false})),
        all(() => db.from('portal_expert_articles').select('id,expert_id,title,slug,summary,lead_text,main_image_url,published_at')
          .not('slug','is',null).neq('slug','').order('published_at',{ascending:false})),
        all(() => db.from('portal_experts').select('*').order('created_at',{ascending:false})),
        db.from('portal_expert_article_subsidies').select('expert_article_id'),
      ]).then(([rows,columns,articles,experts,links]) => {
        if (links.error || !rows.length || new Set(rows.map(r => r.id)).size !== rows.length) throw Error('snapshot');
        const counts = {};
        for (const {expert_article_id:id} of links.data) counts[id]=(counts[id]||0)+1;
        return {subsidies:rows.map(publicRow), columns, articles, experts, counts,
          expertMap:Object.fromEntries(experts.map(e=>[e.id,e]))};
      }).catch(error => {pending=null; throw error;});
    }
    return pending;
  };

  return async (path, item) => {
    if (item) return render({subsidies:[publicRow(item)]},path,assets);
    const detail = path.match(/^\/(column|expert-articles)\/([^/]+)$/);
    const page = path.match(/^\/ehime-subsidy\/page\/([1-9]\d{0,5})$/);
    if (detail) {
      let slug;
      try { slug = decodeURIComponent(detail[2]); } catch {return null;}
      const column = detail[1] === 'column';
      const { data, error } = await db.from(column?'portal_columns':'portal_expert_articles').select('*').eq('slug',slug).maybeSingle();
      if (error) throw error;
      if (!data && !routes.has(path)) return null;
      if (column) return render({columns:data?[data]:[]},path,assets);
      const links = await db.from('portal_expert_article_subsidies').select('subsidy_id,note')
        .eq('expert_article_id',data.id).order('sort_order');
      if (links.error) throw links.error;
      const {expertMap,subsidies} = await lists();
      const related = links.data.flatMap(l => subsidies.filter(r => r.id===l.subsidy_id).map(r=>({...r,note:l.note})));
      return render({articles:[data],expertMap,related:{[data.id]:related}},path,assets);
    }
    if (!page && !routes.has(path)) return null;
    const snapshot = await lists();
    if (page && (+page[1]<2 || +page[1]>Math.ceil(snapshot.subsidies.length/PAGE_SIZE))) return null;
    const expert = path==='/expert-articles';
    return render({
      subsidies:path==='/' ? snapshot.subsidies.filter(isItemOpen).slice(0,5) :
        /^\/(?:ehime-subsidy|area|purpose|feature|features)(?:\/|$)/.test(path) ? snapshot.subsidies : [],
      columns:['/columns','/beginners'].includes(path)?snapshot.columns:snapshot.columns.filter(c=>c.category!=='特集').slice(0,3),
      articles:expert?snapshot.articles:snapshot.articles.slice(0,3),
      experts:path==='/experts'?snapshot.experts:[],expertMap:snapshot.expertMap,counts:snapshot.counts
    },path,assets);
  };
}
