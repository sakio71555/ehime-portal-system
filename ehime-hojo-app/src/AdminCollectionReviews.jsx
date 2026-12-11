import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from './lib/supabaseClient';
import './AdminCollectionReviews.css';

const programs = { 852: '今治市・スタートアップ創業支援補助金', 1108: '松野町・既存借入者向け利子補給' };
const fields = {
  intake_end: '申請期限', summary: '概要', intake_kind: '受付区分',
  eligible_loan_principal_max_yen: '借入元本の上限', interest_period_text: '利子の計算期間',
};
const states = {
  pending: '承認待ち', revision_ready: '再申請待ち', returned: '差し戻し済み',
  blocked: '保留', no_change: '差分なし', approved: '承認済み',
};
const approvalStates = new Set(['pending', 'revision_ready']);
const output = value => value == null ? '未設定' : String(value);

function Evidence({ source }) {
  let url;
  try {
    const parsed = new URL(source.url);
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) url = parsed.href;
  } catch { /* The reference is still displayed as text. */ }
  return (
    <li>
      <span className="collection-muted">{fields[source.field] || '公式資料'}： </span>
      {url ? <a href={url} target="_blank" rel="noopener noreferrer">{source.locator}</a> : source.locator}
      {source.excerpt && <p>{source.excerpt}</p>}
    </li>
  );
}

function Decisions({ review, busy, mutate }) {
  const [action, setAction] = useState(null);
  const [note, setNote] = useState('');
  const [guidance, setGuidance] = useState(true);
  const needsNote = action === 'return' || action === 'revise';
  if (!['pending', 'revision_ready', 'returned', 'blocked'].includes(review.state)) return null;
  const commands = {
    approve: '承認して公開に反映', return: '理由を保存して差し戻し', revise: '公式資料を再取得して再レビュー', resubmit: '再申請する',
  };
  function submit(event) {
    event.preventDefault();
    if (busy || (needsNote && !note.trim())) return;
    mutate(action, { note: note.trim(), guidance });
  }
  return (
    <section className="collection-action" aria-label="レビュー操作">
      {!action ? <div className="collection-buttons">
        {review.state === 'pending' && <>
          <button type="button" disabled={busy} onClick={() => setAction('approve')}>承認</button>
          <button type="button" disabled={busy} onClick={() => setAction('return')}>差し戻し</button>
        </>}
        {review.state === 'revision_ready' && <button type="button" disabled={busy} onClick={() => setAction('resubmit')}>再申請</button>}
        {['returned','blocked'].includes(review.state) && <button type="button" disabled={busy} onClick={() => setAction('revise')}>修正・再レビュー</button>}
      </div> : (
        <form onSubmit={submit}>
          {needsNote && <label className="collection-note">{action === 'return' ? '差し戻し理由' : '修正メモ（管理用）'}
            <textarea rows={3} maxLength={500} required value={note} onChange={event => setNote(event.target.value)} disabled={busy} />
          </label>}
          {action === 'revise' && <label className="collection-checkbox">
            <input type="checkbox" checked={guidance} onChange={event => setGuidance(event.target.checked)} disabled={busy} />
            概要に公式の申請案内への確認を追記
          </label>}
          {action === 'approve' && <p className="collection-warning">表示されている差分が本番の公開ページに反映されます。</p>}
          {action === 'resubmit' && <p>承認待ちに戻します。公開ページは変更しません。</p>}
          <div className="collection-buttons">
            <button type="submit" className="primary" disabled={busy || (needsNote && !note.trim())}>{commands[action]}</button>
            <button type="button" disabled={busy} onClick={() => { setAction(null); setNote(''); }}>キャンセル</button>
          </div>
        </form>
      )}
    </section>
  );
}

export default function AdminCollectionReviews({ accessToken }) {
  const [target, setTarget] = useState(852);
  const [reviews, setReviews] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (signal) => {
    const { data, error: failure } = await supabase.from('portal_collection_reviews')
      .select('id,legacy_id,parent_id,state,differences,sources,hold_reasons,revision_note,decision_reason,created_at,submitted_at,decided_at')
      .in('legacy_id', [852,1108]).order('id', { ascending: false }).limit(80).abortSignal(signal || new AbortController().signal);
    if (signal?.aborted) return;
    if (failure) throw failure;
    setReviews(data);
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    load(abort.signal).catch(() => { if (!abort.signal.aborted) setError(true); });
    return () => abort.abort();
  }, [load]);

  const history = reviews?.filter(row => row.legacy_id === target) || [];
  const latest = history[0];
  async function run(action, values = {}) {
    if (busy) return;
    setBusy(true);
    setError(false);
    setMessage('');
    try {
      if (action === 'collect' || action === 'revise') {
        const response = await fetch('/api/admin/collection-reviews/collect', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
          body: JSON.stringify(action === 'collect' ? { target } : {
            target, parent: latest.id, note: values.note, guidance: values.guidance,
          }),
        });
        if (!response.ok) throw new Error('Collection rejected');
      } else {
        const { error: failure } = await supabase.rpc('portal_decide_collection_review', {
          review_id: latest.id, operation: action, reason: action === 'return' ? values.note : null,
        });
        if (failure) throw failure;
      }
      await load();
      setMessage(action === 'approve' ? '承認済みの版を本番の公開ページに反映しました。' : 'レビューの状態を更新しました。');
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="admin-collection">
      <nav aria-label="管理画面の移動">
        <Link to="/admin?tab=crawler">クローラー管理</Link>{' / '}
        <Link to="/admin">補助金管理</Link>
      </nav>
      <header className="collection-heading">
        <h1>公式資料の収集レビュー</h1>
        <label>対象制度
          <select value={target} onChange={event => setTarget(Number(event.target.value))} disabled={busy}>
            {Object.entries(programs).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <button type="button" className="primary" disabled={busy || !reviews || approvalStates.has(latest?.state)}
          onClick={() => run('collect')}>{busy ? '処理中…' : '公式資料を取得'}</button>
      </header>
      {error && <p role="alert">操作を完了できませんでした。画面を再読み込みして現在の状態を確認してください。</p>}
      {message && <p role="status">{message}</p>}
      {!reviews && !error && <p role="status">レビューを読み込み中…</p>}
      {reviews && !latest && <p>レビューはまだ登録されていません。</p>}
      {latest && <>
        <section className="collection-section">
          <h2>{programs[target]} <span className="collection-state">{states[latest.state]}</span></h2>
          <p>{latest.state === 'pending' ? '公開方式：管理者の承認後に反映' : '公開方式：自動公開なし'}</p>
          {latest.hold_reasons.length > 0 && <ul className="collection-warning">{latest.hold_reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>}
          {latest.decision_reason && <p>差し戻し理由：{latest.decision_reason}</p>}
          {latest.revision_note && <p>修正メモ：{latest.revision_note}</p>}
          <Decisions key={latest.id + latest.state} review={latest} busy={busy} mutate={run} />
          {latest.state === 'approved' && <Link to={'/subsidy/' + target}>公開ページを確認</Link>}
        </section>
        <section className="collection-section">
          <h2>公開中の版との差分</h2>
          {Object.keys(latest.differences).length ? (
            <dl className="collection-diff">{Object.entries(latest.differences).map(([field, values]) => (
              <div key={field}><dt>{fields[field] || field}</dt><dd><span>現在</span>{output(values.before)}</dd><dd><span>候補</span>{output(values.after)}</dd></div>
            ))}</dl>
          ) : <p>公開へ反映する差分はありません。</p>}
        </section>
        <section className="collection-section">
          <h2>公式資料の根拠</h2>
          {latest.sources.length ? <ul className="collection-evidence">{latest.sources.map((source, index) => <Evidence key={index} source={source} />)}</ul>
            : <p>照合できた根拠はありません。</p>}
        </section>
        <details className="collection-section">
          <summary>レビュー履歴（{history.length}件）</summary>
          <ul className="collection-evidence">{history.map(row => <li key={row.id}>
            <strong>{states[row.state]}</strong> {new Date(row.decided_at || row.created_at).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}
            {row.submitted_at && <p>再申請済み</p>}
            {row.revision_note && <p>修正メモ：{row.revision_note}</p>}
            {row.decision_reason && <p>差し戻し理由：{row.decision_reason}</p>}
          </li>)}</ul>
        </details>
      </>}
    </main>
  );
}
