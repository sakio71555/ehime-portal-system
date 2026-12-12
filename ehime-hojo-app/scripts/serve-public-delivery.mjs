import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { buildPublicArtifacts, createPortalDeliveryClient } from './generate-sitemap.mjs';

export function createPublicDeliveryHandler({ client, serveIndex, pages, now = Date.now }) {
  let sitemap;
  let expires = 0;
  let pending;
  const loadSitemap = () => {
    if (sitemap && now() < expires) return sitemap;
    pending ||= buildPublicArtifacts(client).then(({ xml }) => {
      sitemap = xml;
      expires = now() + 60_000;
      return xml;
    }).finally(() => { pending = undefined; });
    return pending;
  };

  return async (req, res) => {
    const send = (code, body, type = 'text/plain; charset=utf-8', headers = {}) => {
      res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Method not allowed', undefined, { Allow: 'GET, HEAD' });
    try {
      const { pathname, search } = new URL(req.url, 'http://localhost');
      if (pathname === '/sitemap.xml') return send(200, await loadSitemap(), 'application/xml; charset=utf-8');
      const route = pathname.match(/^\/subsidy\/([1-9]\d{0,18})(\/?)$/);
      if (!route && pages && !pathname.startsWith('/subsidy/')) {
        const canonical = pathname === '/ehime-subsidy' ? pathname + '/' :
          pathname === '/ehime-subsidy/' || pathname === '/' ? pathname : pathname.replace(/\/$/, '');
        const html = await pages(canonical);
        if (!html) return send(404, 'Not found');
        if (canonical !== pathname) return send(301, '', undefined, { Location: canonical + search });
        return send(200, html, 'text/html; charset=utf-8');
      }
      if (!route || BigInt(route[1]) > 9223372036854775807n) return send(404, 'Not found');
      const { data, error } = await client.from('portal_subsidies').select(pages ? '*' : 'id').eq('id', route[1]).maybeSingle();
      if (error) throw error;
      if (!data) return send(404, 'Not found');
      if (route[2]) return send(301, '', undefined, { Location: `/subsidy/${route[1]}${search}` });
      return send(200, pages ? await pages(pathname, data) : await serveIndex(), 'text/html; charset=utf-8');
    } catch {
      return send(503, 'Temporarily unavailable', undefined, { 'Retry-After': '30' });
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const client = createPortalDeliveryClient();
  const serveIndex = () => readFile(process.env.PORTAL_INDEX_FILE || 'dist/index.html');
  const port = Number(process.env.PORTAL_DELIVERY_PORT || 3180);
  const pages = process.env.PORTAL_RENDER === '1'
    ? await (await import('./portal-pages.mjs')).createPages(client, process.env.PORTAL_INDEX_FILE || 'dist/index.html') : null;
  createServer(createPublicDeliveryHandler({ client, serveIndex, pages })).listen(port, '127.0.0.1', () => {
    console.log(`Public delivery listening on http://127.0.0.1:${port}`);
  });
}
