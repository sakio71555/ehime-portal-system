import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from './lib/supabaseClient';
import { recentUnreviewedSources } from './adminReviewFilters';
import AdminOperationsHeader from './AdminOperationsHeader';
import './AdminCrawler.css';

const API_BASE =
  import.meta.env.VITE_CRAWLER_ADMIN_API_BASE || '/api/admin/crawler';

const TARGETS = [
  {
    id: 'all',
    title: '全体クロール',
    label: '全体を収集',
    description: '公式サイトとJグランツ',
  },
  {
    id: 'official',
    title: '公式サイト',
    label: '公式サイトを収集',
    description: '自治体・支援機関',
  },
  {
    id: 'jgrants',
    title: 'Jグランツ',
    label: 'Jグランツを取り込む',
    description: '補助金電子申請システム',
  },
];

function formatDateTime(value) {
  if (!value) return '未実行';

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '未実行';

  return date.toLocaleString('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function statusLabel(status) {
  if (status === 'success') return '成功';
  if (status === 'failed') return '失敗';
  if (status === 'running') return '実行中';
  return '未実行';
}

function RunHistory({ lastRuns }) {
  const metrics = {
    inserted: '新規下書き', updated: '更新', review_pending: '取込差分',
    draft_duplicates: '重複候補', draft_held: '保留', excluded_region: '地域外',
    verified_published: '公式照合で公開', verified_held: '公式照合で保留',
    skipped: 'スキップ', errors: 'エラー',
  };
  return (
    <section className="crawler-section crawler-history" aria-labelledby="crawler-history-title">
      <h2 id="crawler-history-title">前回の実行結果</h2>
      <ul className="crawler-run-list">
        {TARGETS.map(target => {
          const run = lastRuns[target.id];
          return <li key={target.id}>
            <div className="crawler-run-heading">
              <strong>{target.title}</strong>
              <span className="crawler-status" data-tone={run?.status}>{statusLabel(run?.status)}</span>
              {run && <span className="crawler-time">{formatDateTime(run.finishedAt || run.startedAt)}</span>}
            </div>
            {run && <dl className="crawler-metrics">{Object.entries(metrics)
              .filter(([key]) => run.summary?.[key] != null)
              .map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{run.summary[key]}</dd></div>)}</dl>}
            {run?.error && <p className="crawler-error">{run.error}</p>}
          </li>;
        })}
      </ul>
    </section>
  );
}

function Workflow({ autoPublish, targets }) {
  return (
    <section className="crawler-workflow" aria-labelledby="crawler-workflow-title">
      <div className="crawler-workflow-heading">
        <h2 id="crawler-workflow-title">収集後の確認</h2>
        <span className="crawler-policy">{autoPublish == null ? '公開設定未取得' : autoPublish ? '公式照合済みのみ自動公開' : '手動承認'}</span>
      </div>
      <div className="crawler-workflow-grid">
        <section>
          <h3>新規の下書き</h3>
          <a className="crawler-primary-link" href="/admin?view=drafts&review=unchecked">通常確認を開く</a>
          <div className="crawler-queue-links">
            <a href="/admin?view=drafts&review=held">保留</a>
            <a href="/admin?view=drafts&review=duplicates">重複候補</a>
            <a href="/admin?view=excluded">掲載対象外</a>
            <a href="/admin?view=archived">募集終了</a>
          </div>
        </section>
        <section>
          <h3>公式資料の収集レビュー</h3>
          <div className="crawler-scope">今治市の創業支援・松野町の利子補給</div>
          <a className="crawler-primary-link" href="/admin/collection-review">根拠・差分を確認</a>
        </section>
      </div>
      {autoPublish && targets?.length > 0 && (
        <div className="crawler-auto-publish-targets">
          <h3>自動公開の照合対象</h3>
          <ul>{targets.map(title => <li key={title}>{title}</li>)}</ul>
        </div>
      )}
    </section>
  );
}

function SourceInbox({ sources }) {
  return (
      <section className="crawler-section crawler-source-inbox" aria-labelledby="crawler-sources-title">
        <h2 id="crawler-sources-title">既存制度の取込差分 <span>直近</span></h2>
        {!sources && <p role="status">取込差分を読み込み中…</p>}
        {sources?.error && <p role="alert">取込差分を取得できませんでした。状態を更新して再確認してください。</p>}
        {sources && !sources.error && !sources.items.length && <p>直近の未確認差分はありません。</p>}
        {!!sources?.items.length && <ul className="crawler-source-list">
          {sources.items.map(row => <li key={row.id}>
            <a href={'/admin?subsidy=' + encodeURIComponent(row.subsidy_id)}>
              {row.subsidy?.title || '制度 ID ' + row.subsidy_id}
            </a>
            <span>{row.kind === 'jgrants' ? 'Jグランツ' : '公式資料'} / {formatDateTime(row.observed_at)}</span>
          </li>)}
        </ul>}
      </section>
  );
}

export default function AdminCrawler() {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [runningTarget, setRunningTarget] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [statusError, setStatusError] = useState('');
  const [sources, setSources] = useState(null);
  const [sourceRefresh, setSourceRefresh] = useState(0);

  const isRunning = Boolean(status?.is_running);
  const lastRuns = status?.lastRuns || {};
  const latestLogTail = status?.latestLog?.tail || '';

  const getAuthHeaders = useCallback(async () => {
    if (!supabase) throw new Error('Supabase接続情報が設定されていません。');

    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;

    const accessToken = data?.session?.access_token;
    if (!accessToken) throw new Error('管理者ログイン情報を取得できませんでした。');

    return {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    };
  }, []);

  const fetchStatus = useCallback(async (signal) => {
    try {
      const headers = await getAuthHeaders();
      const response = await fetch(`${API_BASE}/status`, { headers, signal });
      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(payload.message || 'クローラー状態の取得に失敗しました。');
      }
      if (typeof payload.is_running !== 'boolean') {
        throw new Error('クローラー状態を確認できませんでした。');
      }

      if (!signal?.aborted) {
        setStatus(payload);
        setStatusError('');
      }
    } catch (error) {
      if (!signal?.aborted) setStatusError(error.message);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    const request = new AbortController();
    const poll = () => fetchStatus(request.signal);
    poll();
    const timer = window.setInterval(poll, 15000);
    return () => {
      request.abort();
      window.clearInterval(timer);
    };
  }, [fetchStatus]);

  useEffect(() => {
    const request = new AbortController();
    async function loadSources() {
      try {
        const { data, error } = await supabase.from('subsidy_review_inbox')
          .select('id,subsidy_id,kind,state,source_url,observed_at,reviewed_at,subsidy:subsidies(title)')
          .order('id', { ascending: false }).limit(80).abortSignal(request.signal);
        if (error) throw error;
        if (!request.signal.aborted) setSources({ items: recentUnreviewedSources(data || []) });
      } catch {
        if (!request.signal.aborted) setSources({ error: true, items: [] });
      }
    }
    loadSources();
    return () => request.abort();
  }, [sourceRefresh, lastRuns.all?.finishedAt, lastRuns.official?.finishedAt, lastRuns.jgrants?.finishedAt]);

  const runCrawler = async (target) => {
    if (isRunning || runningTarget || !status || statusError) return;

    setRunningTarget(target);
    setErrorMessage('');

    try {
      const headers = await getAuthHeaders();
      const response = await fetch(`${API_BASE}/run`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ target }),
      });
      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(payload.message || 'クローラーの開始に失敗しました。');
      }

      await fetchStatus();
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setRunningTarget('');
    }
  };

  const handleLogout = async () => {
    await supabase.auth.signOut();
    window.location.href = '/';
  };

  return (
    <div className="admin-crawler">
      <AdminOperationsHeader active="crawler" onLogout={handleLogout} sidebar />

      <main className="crawler-content">
        <header className="crawler-overview">
          <div>
            <h1>クローラー管理</h1>
            <div className="crawler-overview-labels">
              <span className="crawler-status" role="status" data-tone={statusError ? 'failed' : isRunning ? 'running' : status ? 'success' : undefined}>
                {statusError ? '状態取得エラー' : loading ? '状態を取得中' : isRunning ? '実行中' : '待機中'}
              </span>
              <span>{status?.auto_publish == null ? '公開設定未取得' : status.auto_publish
                ? `自動公開の対象 ${status.auto_publish_targets?.length ?? 0}件` : '自動公開なし'}</span>
            </div>
          </div>
          <button className="crawler-button" type="button" disabled={loading} onClick={() => {
            fetchStatus();
            setSourceRefresh(value => value + 1);
          }}>状態を更新</button>
        </header>

        {statusError && <p role="alert" className="crawler-error">{statusError}</p>}
        {errorMessage && <p role="alert" className="crawler-error">{errorMessage}</p>}

        <div className="crawler-layout">
            <section className="crawler-section crawler-commands" aria-labelledby="crawler-run-title">
              <h2 id="crawler-run-title">収集を実行</h2>
              <ul className="crawler-command-list">
                {TARGETS.map(target => (
                  <li key={target.id}>
                    <div><h3>{target.title}</h3><span>{target.description}</span></div>
                    <button
                      className={'crawler-button' + (target.id === 'all' ? ' crawler-button-primary' : '')}
                      type="button"
                      onClick={() => runCrawler(target.id)}
                      disabled={isRunning || Boolean(runningTarget) || !status || Boolean(statusError)}
                    >
                      {runningTarget === target.id ? '開始中…' : target.label}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          <Workflow autoPublish={status?.auto_publish} targets={status?.auto_publish_targets} />
          <RunHistory lastRuns={lastRuns} />
        </div>

        <SourceInbox sources={sources} />

        <details className="crawler-log" open={Boolean(isRunning)}>
          <summary>最新ログ <span>末尾100行</span></summary>
          <div className="crawler-log-body">
            <p>{status?.latestLog?.file || 'ログなし'}</p>
            <pre>{latestLogTail || 'まだ表示できるログがありません。'}</pre>
          </div>
        </details>
      </main>
    </div>
  );
}
