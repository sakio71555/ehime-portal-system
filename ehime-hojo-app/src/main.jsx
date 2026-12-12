import React from 'react';
import ReactDOM from 'react-dom/client';
import { PublicSnapshot } from './publicSnapshot';
import { BrowserRouter, useLocation } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import './index.css';
import App from './App.jsx';

/**
 * 本番環境で :8080 付きURLに入ってしまった場合、
 * 正式URL https://ehime-hojokin.jp/... に戻す。
 *
 * 例:
 * http://ehime-hojokin.jp:8080/subsidy/1317/
 * ↓
 * https://ehime-hojokin.jp/subsidy/1317/
 */
const normalizeProductionUrl = () => {
  if (typeof window === 'undefined') return;

  const { hostname, port, pathname, search, hash } = window.location;

  const isProductionHost =
    hostname === 'ehime-hojokin.jp' || hostname === 'www.ehime-hojokin.jp';

  if (!isProductionHost) return;

  if (port === '8080') {
    const nextUrl = `https://ehime-hojokin.jp${pathname}${search}${hash}`;
    window.location.replace(nextUrl);
  }
};

normalizeProductionUrl();

const initial = document.getElementById('portal-data');
const initialPath = window.location.pathname;
const snapshot = initial ? JSON.parse(initial.textContent) : null;
initial?.remove();

function Portal() {
  const location = useLocation();
  // A server response only contains data for the initial route, never the next SPA route.
  const initialKey = React.useRef(location.key);
  const current = snapshot && location.key === initialKey.current && location.pathname === initialPath ? snapshot : null;
  return (
    <PublicSnapshot.Provider value={current}>
      <App key={current ? 'initial' : 'client'} />
    </PublicSnapshot.Provider>
  );
}

const root = document.getElementById('root');
const app = <React.StrictMode><HelmetProvider><BrowserRouter><Portal /></BrowserRouter></HelmetProvider></React.StrictMode>;
if (snapshot) ReactDOM.hydrateRoot(root, app);
else ReactDOM.createRoot(root).render(app);
