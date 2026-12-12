import React from 'react';
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import App from '../src/App';
import { PublicSnapshot } from '../src/publicSnapshot';

export { publicRow } from '../src/officialCorrections.js';
export function render(snapshot, location, assets) {
  return '<!doctype html>' + renderToString(
    <html lang="ja">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <meta name="theme-color" content="#0f766e" />
        {assets.css.map(href => <link key={href} rel="stylesheet" href={href} />)}
      </head>
      <body>
        <div id="root">
          <HelmetProvider>
            <PublicSnapshot.Provider value={snapshot}>
              <StaticRouter location={location}><App /></StaticRouter>
            </PublicSnapshot.Provider>
          </HelmetProvider>
        </div>
        {assets.embed && <script id="portal-data" type="application/json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(snapshot).replace(/</g, '\\u003c') }} />}
        <script type="module" src={assets.js} />
      </body>
    </html>
  );
}
