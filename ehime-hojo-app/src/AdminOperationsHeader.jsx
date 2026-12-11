import React from 'react';
import './AdminCrawler.css';

const pages = [
  ['subsidies', '/admin', '補助金管理'],
  ['crawler', '/admin?tab=crawler', 'クローラー管理'],
  ['review', '/admin/collection-review', '収集レビュー'],
  ['experts', '/admin?tab=experts', '専門家管理'],
  ['columns', '/admin?tab=columns', 'コラム管理'],
  ['features', '/admin?tab=features', '特集記事制作'],
  ['expert-articles', '/admin?tab=expert-articles', '専門家記事'],
];

export default function AdminOperationsHeader({ active, onLogout, sidebar = false }) {
  return (
    <header className={sidebar ? 'admin-operations-header admin-operations-sidebar' : 'admin-operations-header'}>
      <a className="admin-operations-brand" href="/admin">
        <img src="/favicon-32x32.png" alt="" width="28" height="28" />
        <strong>えひめ補助金管理</strong>
      </a>
      <nav aria-label="管理画面">
        {pages.map(([key, href, label]) =>
          <a key={key} href={href} aria-current={active === key ? 'page' : undefined}>{label}</a>
        )}
      </nav>
      <button type="button" onClick={onLogout}>ログアウト</button>
    </header>
  );
}
