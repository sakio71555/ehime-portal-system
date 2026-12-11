import React, { useEffect, useState } from 'react';

const labels = {
  title: '制度名', organization: '実施機関', region_text: '地域',
  application_status: '受付状態', application_start_date: '受付開始日',
  application_end_date: '受付終了日', application_period_text: '申請期間',
  amount_max_yen: '上限額（円）', amount_text: '交付額', subsidy_rate_text: '補助率',
  target_entities_arr: '対象者', target_expenses_arr: '対象経費', official_url: '公式URL', summary: '概要',
};

const describe = value => Array.isArray(value) ? value.join('、') || '未記載' : String(value ?? '未記載');
const safeSource = value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
};

export default function AdminSourceChanges({ client, subsidyId }) {
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(null);
  const [ackError, setAckError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!client || !subsidyId) return undefined;
    async function load() {
      const { data, error } = await client.from('subsidy_review_inbox')
        .select('id,kind,state,source_url,observed_at,reviewed_at,previous,candidate')
        .eq('subsidy_id', subsidyId).order('id', { ascending: false }).limit(60);
      if (cancelled) return;
      const latest = new Map();
      for (const row of data || []) {
        const key = row.kind + ' ' + row.source_url;
        if (!latest.has(key)) latest.set(key, row);
      }
      setResult({ subsidyId, error: Boolean(error), rows: [...latest.values()] });
    }
    load();
    return () => { cancelled = true; };
  }, [client, subsidyId]);

  if (!result || result.subsidyId !== subsidyId) return null;
  if (result.error) return <p role="status">資料差分を取得できませんでした。</p>;
  const pending = result.rows.filter(row => row.state === 'pending' && !row.reviewed_at);
  if (!pending.length) return null;

  async function acknowledge(id) {
    setBusy(id);
    setAckError(false);
    const stamp = new Date().toISOString();
    try {
      const { error, data } = await client.from('subsidy_review_inbox').update({ reviewed_at: stamp })
        .eq('id', id).eq('subsidy_id', subsidyId).is('reviewed_at', null).select('id').maybeSingle();
      if (error || !data) throw new Error('Review acknowledgement failed');
      setResult(current => current?.subsidyId === subsidyId ? {
        ...current, rows: current.rows.map(row => row.id === id ? { ...row, reviewed_at: stamp } : row),
      } : current);
    } catch {
      setAckError(true);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section style={{ borderBlock: '1px solid #e5e7eb', padding: '16px 0', marginBottom: 24, overflowWrap: 'anywhere', lineHeight: 1.65 }}>
      <h3 style={{ fontSize: 17, margin: '0 0 8px' }}>資料の変更候補（{pending.length}件）</h3>
      {ackError && <p role="alert">確認状態を保存できませんでした。再読み込みしてください。</p>}
      {pending.map(row => {
        const doc = row.kind === 'official_document';
        const url = safeSource(row.source_url);
        return (
          <details key={row.id} style={{ borderBottom: '1px solid #e5e7eb', padding: '10px 0' }}>
            <summary style={{ cursor: 'pointer' }}>{doc ? row.candidate.kindLabel || '公式資料' : 'Jグランツ'} · {new Date(row.observed_at).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}</summary>
            {url && <p><a href={url} target="_blank" rel="noopener noreferrer">公式資料を開く</a></p>}
            {doc ? (
              <>
                <p><strong>変更前の抜粋：</strong>{describe(row.previous.excerpts)}</p>
                <p><strong>変更後の抜粋：</strong>{describe(row.candidate.excerpts)}</p>
                {row.candidate.textTruncated && <p>差分は資料の一部です。</p>}
                {row.candidate.textUnreadable && <p>資料の版が変わりました。本文は抽出できませんでした。</p>}
              </>
            ) : (
              <dl>{Object.entries(row.candidate).filter(([key]) => Object.hasOwn(labels, key)).map(([key, value]) => (
                <React.Fragment key={key}>
                  <dt><strong>{labels[key]}</strong></dt>
                  <dd style={{ marginInlineStart: 16 }}>現行：{describe(row.previous[key])}<br />取得：{describe(value)}</dd>
                </React.Fragment>
              ))}</dl>
            )}
            <button type="button" disabled={busy !== null} onClick={() => acknowledge(row.id)} style={{ minHeight: 44 }}>
              {busy === row.id ? '保存中…' : '確認済みにする'}
            </button>
          </details>
        );
      })}
    </section>
  );
}
