const { createClient } = require('@supabase/supabase-js');
const { sanitizeSubsidyRow } = require('./subsidySafety');
const { JGRANTS_REVIEW_FIELDS, queueJgrantsReview } = require('./reviewInbox');
const { triageJgrantsDraft, jgrantsTriageReviewFields } = require('./jgrantsTriage');

function getSupabaseEnv() {
  const SUPABASE_URL =
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    '';

  const SUPABASE_SERVICE_KEY =
    process.env.SUPABASE_SERVICE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE ||
    process.env.SUPABASE_SERVICE_ROLE_SECRET ||
    '';

  return {
    SUPABASE_URL,
    SUPABASE_SERVICE_KEY,
  };
}

function createSupabaseClient({ requireServiceKey = false } = {}) {
  const { SUPABASE_URL, SUPABASE_SERVICE_KEY } = getSupabaseEnv();

  if (requireServiceKey && (!SUPABASE_URL || !SUPABASE_SERVICE_KEY)) {
    throw new Error(
      '❌ Supabaseへ保存するには SUPABASE_URL と SUPABASE_SERVICE_KEY / SUPABASE_SERVICE_ROLE_KEY が必要です。'
    );
  }

  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    return null;
  }

  return createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

async function upsertSubsidyBySource(supabase, row) {
  const safeRow = sanitizeSubsidyRow(row);

  if (!supabase) {
    throw new Error(
      'Supabaseクライアントが未初期化です。保存するには SUPABASE_URL と SUPABASE_SERVICE_KEY / SUPABASE_SERVICE_ROLE_KEY が必要です。'
    );
  }

  if (!row.source_type || !row.source_external_id) throw new Error('取得元の識別子が不足しています。');
  const { data: existingRows, error: existingError } = await supabase
    .from('subsidies')
    .select(['id', ...JGRANTS_REVIEW_FIELDS].join(','))
    .eq('source_type', row.source_type)
    .eq('source_external_id', row.source_external_id)
    .limit(2);

  if (existingError) {
    throw new Error(`既存確認エラー: ${existingError.message}`);
  }

  if (existingRows?.length > 1) throw new Error('取得元IDが重複しています。既存行は変更しません。');
  if (existingRows?.length === 1) {
    return { outcome: await queueJgrantsReview(supabase, existingRows[0], safeRow) };
  }

  const preliminary = triageJgrantsDraft(row);
  if (preliminary.state === 'excluded') return { outcome: 'excluded', triage: preliminary };

  const { data: sameTitle, error: matchError } = await supabase.from('subsidies')
    .select('id,title,organization,municipality,region_text,application_end_date,official_url,source_url,crawl_status,is_active')
    .eq('title', safeRow.title)
    .in('crawl_status', ['published', 'draft'])
    .order('id').limit(25);
  if (matchError) throw new Error(`同名制度の照合に失敗しました: ${matchError.message}`);

  const triage = sameTitle?.length === 25
    ? { state: 'hold', reason: '同名制度が多数あるため、既存データとの照合が必要です。', duplicateId: null }
    : triageJgrantsDraft(row, sameTitle || []);
  const reviewFields = jgrantsTriageReviewFields(triage);
  const { error: insertError } = await supabase
    .from('subsidies')
    .insert([
      {
        ...safeRow,
        ...reviewFields,
        crawl_status: 'draft',
        is_active: false,
        imported_at: new Date().toISOString(),
      },
    ]);

  if (insertError) {
    throw new Error(`追加エラー: ${insertError.message}`);
  }

  return { outcome: 'inserted', triage };
}

module.exports = {
  getSupabaseEnv,
  createSupabaseClient,
  upsertSubsidyBySource,
};
