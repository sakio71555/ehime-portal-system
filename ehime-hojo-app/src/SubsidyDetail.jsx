import React, { useState, useEffect, useMemo } from 'react';
import { publicRow } from './officialCorrections';
import { usePublicSnapshot } from './publicSnapshot';
import { Link, useParams, useNavigate } from 'react-router-dom';
import Header from './Header';
import { cityLinks } from './directory';
import Footer from './Footer';
import SEO from './components/SEO';
import SubsidySEO from './components/SubsidySEO';
import './SubsidyDetail.css';
import {
  getPurposeTagList,
  getItemRegionCategories,
} from './portalHelpers';
import { supabase } from './lib/supabaseClient';
import { buildDisplaySubsidy } from './utils/subsidyDetailFormatter';

const isValidHttpUrl = (url) => {
  return typeof url === 'string' && /^https?:\/\/[^\s]+$/i.test(url.trim());
};

const evidenceFieldLabels = {
  title: '制度名', expenses: '対象経費', summary: '制度の概要', intake_kind: '受付状況',
  intake_start: '受付開始日', intake_end: '受付終了日',
  interest_period_text: '利子の算定期間', eligible_loan_principal_max_yen: '対象融資の元本',
  grant_max_yen: '交付上限額', grant_amount_text: '交付額', grant_rate_text: '補助率',
  eligibility_text: '対象者',
};

const getStatusStyle = (statusLabel) => {
  if (statusLabel === '受付終了') {
    return {
      backgroundColor: '#9ca3af',
      color: 'white',
    };
  }

  if (statusLabel === '予告') {
    return {
      backgroundColor: '#f59e0b',
      color: 'white',
    };
  }

  if (statusLabel === '公募中') {
    return {
      backgroundColor: '#0f7b6c',
      color: 'white',
    };
  }

  return {
    backgroundColor: '#64748b',
    color: 'white',
  };
};

const nextStep = {
  '受付終了': 'この募集の受付は終了しています。次回の募集や既存利用者の手続きは、実施機関の案内をご覧ください。',
  '予告': '受付開始前の案内です。受付開始日と募集要領の公表状況をご確認ください。',
  '要確認': '受付中とは確認できていません。手続きの前に申請時期を実施機関へお問い合わせください。',
  '公募中': '申請前に、予算による早期終了や受付時間の変更がないかご確認ください。',
};

const normalizeDisplayText = (value) => String(value || '').trim();

const getFirstDisplayValue = (obj, keys = []) => {
  for (const key of keys) {
    const value = normalizeDisplayText(obj?.[key]);
    if (value && !['不明', '未確認', 'null', 'undefined'].includes(value)) {
      return value;
    }
  }

  return '';
};

const formatDateForDetail = (value) => {
  const text = normalizeDisplayText(value);
  if (!text) return '';

  const date = new Date(text);
  if (!Number.isNaN(date.getTime()) && /^\d{4}-\d{2}-\d{2}/.test(text)) {
    return date.toLocaleDateString('ja-JP', {
      timeZone: 'Asia/Tokyo', year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  }

  return text;
};

function TrustInfoBox({ items, status }) {
  const visibleItems = items.filter((item) => item.value || item.showEmpty);

  if (visibleItems.length === 0) return null;

  return (
    <section className="subsidy-detail-trust-box" aria-label="公式情報の確認ポイント">
      <div className="subsidy-detail-trust-header">

        <div>
          <h2 className="subsidy-detail-trust-title">対象と手続き</h2>
          <p className="subsidy-detail-trust-lead">
            {nextStep[status]}
          </p>
        </div>
      </div>

      <dl className="subsidy-detail-trust-grid">
        {visibleItems.map((item) => (
          <div className="subsidy-detail-trust-item" key={item.label}>
            <dt>{item.label}</dt>
            <dd>{item.value || '未確認'}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function RelatedLinks({ subsidy }) {
  const area = cityLinks.find(city => city.label === subsidy.municipality);
  const topic = [
    [/出産|妊婦|子育て|乳幼児/, '/purpose/childcare', '子育て支援'],
    [/創業|起業|スタートアップ/, '/purpose/startup', '創業・起業支援'],
    [/住宅|リフォーム/, '/purpose/housing', '住宅支援'],
    [/デジタル|ＤＸ|DX/, '/purpose/digital', 'デジタル化支援'],
    [/省エネ|太陽光/, '/purpose/energy-saving', '省エネ支援'],
    [/給付金/, '/purpose/benefits', '給付金'],
  ].find(([pattern]) => pattern.test(subsidy.title));
  return (
    <nav aria-label="関連する制度を探す" className="subsidy-next">
      {area && <Link to={area.to}>{area.label}の補助金</Link>}
      {topic && <Link to={topic[1]}>{topic[2]}を探す</Link>}
      <Link to="/ehime-subsidy/">愛媛県の制度一覧</Link>
      <Link to="/search">公募中の制度を検索</Link>
      {/事業者|法人|企業/.test(subsidy.target_entities) && <Link to="/experts">事業者向けの相談先</Link>}
    </nav>
  );
}

export default function SubsidyDetail() {
  const { id: subsidyId } = useParams();
  const navigate = useNavigate();

  const snapshot = usePublicSnapshot();
  const [subsidy, setSubsidy] = useState(() => snapshot ? snapshot.subsidies.find(row => String(row.id) === subsidyId) : null);
  const [loading, setLoading] = useState(() => snapshot ? false : true);

  useEffect(() => {
    if (snapshot) return;
    let cancelled = false;

    const fetchSubsidy = async () => {
      if (!supabase || !subsidyId) {
        if (!cancelled) {
          setSubsidy(null);
          setLoading(false);
        }
        return;
      }

      try {
        const { data, error } = await supabase
          .from('portal_subsidies')
          .select('*')
          .eq('id', subsidyId)
          .eq('is_active', true)
          .eq('crawl_status', 'published')
          .maybeSingle();

        if (error) {
          console.error('補助金詳細取得エラー:', error);
        }

        if (!cancelled) {
          setSubsidy(data ? publicRow(data) : null);
          setLoading(false);
        }
      } catch (err) {
        console.error('補助金詳細取得エラー:', err);

        if (!cancelled) {
          setSubsidy(null);
          setLoading(false);
        }
      }
    };

    fetchSubsidy();

    return () => {
      cancelled = true;
    };
  }, [snapshot, subsidyId]);

  const purposeTags = useMemo(() => {
    if (!subsidy) return [];
    return getPurposeTagList(subsidy);
  }, [subsidy]);

  const regionTags = useMemo(() => {
    if (!subsidy) return [];
    return getItemRegionCategories(subsidy);
  }, [subsidy]);

  const display = useMemo(() => {
    if (!subsidy) return null;

    return buildDisplaySubsidy({
      subsidy,
      purposeTags,
      regionTags,
    });
  }, [subsidy, purposeTags, regionTags]);

  if (loading) {
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          minHeight: '100vh',
          backgroundColor: '#f9fafb',
        }}
      >
        <SEO
          title="補助金情報を読み込み中"
          description="愛媛県内の補助金・助成金情報を読み込んでいます。"
          canonical={`/subsidy/${subsidyId || ''}`}
        />

        <Header />

        <div
          style={{
            flex: 1,
            textAlign: 'center',
            padding: '100px 24px',
            color: '#6b7280',
          }}
        >
          ⏳ 読み込み中...
        </div>

        <Footer />
      </div>
    );
  }

  if (!subsidy || !display) {
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          minHeight: '100vh',
          backgroundColor: '#f9fafb',
        }}
      >
        <SEO
          title="補助金情報が見つかりません"
          description="指定された補助金情報は見つかりませんでした。公開終了、または非公開になっている可能性があります。"
          canonical={`/subsidy/${subsidyId || ''}`}
          noindex
        />

        <Header />

        <main
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '80px 24px',
          }}
        >
          <div
            style={{
              maxWidth: '640px',
              width: '100%',
              backgroundColor: 'white',
              borderRadius: '16px',
              padding: '40px',
              textAlign: 'center',
              boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)',
              border: '1px solid #e5e7eb',
            }}
          >
            <div style={{ fontSize: '40px', marginBottom: '16px' }}>🔍</div>

            <h1
              style={{
                fontSize: '22px',
                color: '#111827',
                margin: '0 0 12px',
              }}
            >
              補助金情報が見つかりませんでした
            </h1>

            <p
              style={{
                fontSize: '14px',
                color: '#6b7280',
                lineHeight: '1.8',
                margin: '0 0 24px',
              }}
            >
              指定された補助金情報は、公開終了・非公開・削除済みの可能性があります。
              <br />
              最新の補助金情報は一覧ページからご確認ください。
            </p>

            <button
              onClick={() => navigate('/search')}
              style={{
                backgroundColor: '#526b5d',
                color: 'white',
                border: 'none',
                padding: '12px 24px',
                borderRadius: '8px',
                fontSize: '15px',
                fontWeight: 'bold',
                cursor: 'pointer',
              }}
            >
              補助金一覧へ戻る
            </button>
          </div>
        </main>

        <Footer />
      </div>
    );
  }

  const statusStyle = getStatusStyle(display.status);
  const region = display.region?.startsWith('全国/') ? '全国' : display.region;
  const canonical = `/subsidy/${subsidyId}`;
  const officialLink = isValidHttpUrl(display.officialUrl)
    ? display.officialUrl.trim()
    : '';
  const checkedAt = getFirstDisplayValue(subsidy, ['official_checked_at']);
  const principal = subsidy.eligible_loan_principal_max_yen;
  const trustItems = [
    { label: '対象者', value: display.targetEntities },
    { label: '対象経費・取り組み', value: subsidy.target_expenses || subsidy.target_expenses_arr?.length ? display.targetExpenses : '' },
    { label: '申請期間', value: display.applicationPeriod },
    { label: '借入元本の上限（補助額ではありません）', value: principal ? Number(principal).toLocaleString('ja-JP') + '円' : '' },
    { label: '利子の算定期間', value: subsidy.interest_period_text },
    { label: '実施機関', value: display.organization },
    { label: '対象地域', value: region },
    { label: 'データ取得日', value: formatDateForDetail(subsidy.fetched_at) },
    { label: '公式情報確認日', value: formatDateForDetail(checkedAt), showEmpty: true },
  ];

  return (
    <div
      className="subsidy-detail-page"
      style={{
        display: 'flex',
        flexDirection: 'column',
        minHeight: '100vh',
        backgroundColor: '#f9fafb',
        fontFamily:
          '"Helvetica Neue", Arial, "Hiragino Kaku Gothic ProN", "Hiragino Sans", Meiryo, sans-serif',
      }}
    >
      <SubsidySEO subsidy={subsidy} canonical={canonical} />

      <Header />

      <main className="subsidy-detail-main" style={{ flex: 1, paddingBottom: '80px' }}>
        <div
          className="subsidy-detail-shell"
          style={{
            maxWidth: '800px',
            margin: '40px auto',
            padding: '0 24px',
          }}
        >
          <div
            className="subsidy-detail-back-wrap"
            style={{
              marginBottom: '24px',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '14px',
            }}
          >
            <button
              className="subsidy-detail-back-button"
              onClick={() => navigate('/search')}
              style={{
                background: 'none',
                border: 'none',
                color: '#6b7280',
                fontSize: '14px',
                fontWeight: 'bold',
                cursor: 'pointer',
                padding: 0,
              }}
            >
              ← 一覧へ戻る
            </button>

            <Link
              to="/ehime-subsidy/"
              style={{
                color: '#0f7b6c',
                fontSize: '14px',
                fontWeight: 800,
                textDecoration: 'none',
              }}
            >
              愛媛県の補助金一覧へ戻る
            </Link>
          </div>

          <article
            className="subsidy-detail-card"
            style={{
              backgroundColor: 'white',
              borderRadius: '16px',
              overflow: 'hidden',
              boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)',
            }}
          >
            <div
              className="subsidy-detail-card-inner"
              style={{
                padding: '40px 48px',
              }}
            >
              <div
                className="subsidy-detail-meta-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  marginBottom: '16px',
                  flexWrap: 'wrap',
                }}
              >
                <span
                  className="subsidy-detail-status"
                  style={{
                    ...statusStyle,
                    fontSize: '13px',
                    fontWeight: 'bold',
                    padding: '4px 12px',
                    borderRadius: '4px',
                  }}
                >
                  {display.status}
                </span>

                <span
                  className="subsidy-detail-region"
                  style={{
                    fontSize: '14px',
                    color: '#6b7280',
                    fontWeight: 'bold',
                  }}
                >
                  📍 {display.organization ? `${display.organization} / ` : ''}
                  {region || '地域未確認'}
                </span>
              </div>

              <h1
                className="subsidy-detail-title"
                style={{
                  fontSize: '28px',
                  color: '#111827',
                  margin: '0 0 24px 0',
                  lineHeight: '1.4',
                  fontWeight: '800',
                }}
              >
                {display.title}
              </h1>
              <p className="subsidy-detail-overview" style={{ lineHeight: 1.85, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                {display.overview}
              </p>

              <div
                className="subsidy-detail-amount-card"
                style={{
                  backgroundColor: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  borderRadius: '8px',
                  padding: '24px',
                  marginBottom: '32px',
                }}
              >
                <div
                  className="subsidy-detail-amount-label"
                  style={{
                    fontSize: '14px',
                    color: '#64748b',
                    fontWeight: 'bold',
                    marginBottom: '8px',
                  }}
                >
                  支援額・算定方法
                </div>

                <div
                  className="subsidy-detail-amount-value"
                  style={{
                    fontSize: '20px',
                    color: '#0f7b6c',
                    fontWeight: '800',
                    lineHeight: '1.4',
                  }}
                >
                  {display.amountMain}
                </div>

                {display.amountSub ? (
                  <div
                    className="subsidy-detail-amount-sub"
                    style={{
                      fontSize: '14px',
                      color: '#475569',
                      marginTop: '8px',
                      lineHeight: '1.6',
                    }}
                  >
                    {display.amountSub}
                  </div>
                ) : null}
              </div>

              <TrustInfoBox items={trustItems} status={display.status} />

              {Array.isArray(subsidy.source_evidence) && subsidy.source_evidence.length > 0 && (
                <details style={{ marginBottom: 24, lineHeight: 1.7, overflowWrap: 'anywhere' }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 700 }}>掲載項目の根拠資料</summary>
                  <ul>
                    {subsidy.source_evidence.filter(ref => evidenceFieldLabels[ref.field] && isValidHttpUrl(ref.url)).map(ref => (
                      <li key={JSON.stringify([ref.field, ref.url, ref.locator])}>
                        {evidenceFieldLabels[ref.field]}：<a href={ref.url} target="_blank" rel="noopener noreferrer">{ref.locator}</a>
                      </li>
                    ))}
                  </ul>
                </details>
              )}



              {display.tags.length > 0 && (
                <div className="subsidy-detail-tags-section" style={{ marginBottom: '40px' }}>
                  <h4
                    className="subsidy-detail-tags-heading"
                    style={{
                      fontSize: '14px',
                      color: '#64748b',
                      marginBottom: '12px',
                    }}
                  >
                    🏷 関連キーワード
                  </h4>

                  <div
                    className="subsidy-detail-tags"
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: '8px',
                    }}
                  >
                    {display.tags.map((tag) => (
                      <span
                        className="subsidy-detail-tag"
                        key={tag}
                        style={{
                          backgroundColor: '#ecfdf5',
                          color: '#059669',
                          padding: '6px 14px',
                          borderRadius: '20px',
                          fontSize: '13px',
                          border: '1px solid #a7f3d0',
                          fontWeight: 'bold',
                        }}
                      >
                        # {tag}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="subsidy-detail-official-wrap" style={{ textAlign: 'center', marginBottom: '32px' }}>
                {officialLink ? (
                  <a
                    className="subsidy-detail-official-link"
                    href={officialLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      display: 'inline-block',
                      backgroundColor: '#e76305',
                      color: 'white',
                      padding: '16px 32px',
                      borderRadius: '8px',
                      fontSize: '16px',
                      fontWeight: 'bold',
                      textDecoration: 'none',
                      boxShadow: '0 4px 6px rgba(231, 99, 5, 0.2)',
                    }}
                  >
                    公式ページで詳細を確認する ↗
                  </a>
                ) : (
                  <div
                    className="subsidy-detail-official-empty"
                    style={{
                      display: 'inline-block',
                      backgroundColor: '#f3f4f6',
                      color: '#6b7280',
                      padding: '16px 32px',
                      borderRadius: '8px',
                      fontSize: '15px',
                      fontWeight: 'bold',
                      border: '1px solid #e5e7eb',
                    }}
                  >
                    公式ページURLは登録されていません
                  </div>
                )}
              </div>

              <div
                className="subsidy-detail-disclaimer"
                style={{
                  fontSize: '13px',
                  color: '#6b7280',
                  lineHeight: '1.6',
                  padding: '16px',
                  borderRadius: '8px',
                  marginBottom: '48px',
                  backgroundColor: '#f9fafb',
                  border: '1px solid #e5e7eb',
                }}
              >
                掲載している情報は、AIを活用して収集・整理したデータをもとに作成しております。
                そのため、内容に誤りや最新情報との相違が含まれる可能性がございます。
                ご利用の際は、必ず各制度・事業の公式ページにて最新かつ正確な情報をご確認くださいますようお願いいたします。
              </div>

              <RelatedLinks subsidy={subsidy} />
            </div>
          </article>
        </div>
      </main>

      <Footer />
    </div>
  );
}
