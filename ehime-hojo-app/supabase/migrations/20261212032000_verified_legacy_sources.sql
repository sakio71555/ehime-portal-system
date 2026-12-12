-- Only an operator can attest a legacy record. A newer Core release always wins.
-- Do not expose free-form scraper or administrative evidence through the public view.
create table subsidy_core.legacy_verification (
  legacy_id bigint primary key references public.subsidies(id) on delete cascade,
  facts_hash bytea not null check (octet_length(facts_hash) = 32),
  refs jsonb not null check (jsonb_typeof(refs) = 'array' and jsonb_array_length(refs) between 1 and 60),
  checked_at date not null
);
alter table subsidy_core.legacy_verification enable row level security;
revoke all on subsidy_core.legacy_verification from public, anon, authenticated, service_role;

create or replace view public.portal_subsidies with (security_barrier = true) as
select s.id, coalesce(v.title,s.title) as title, s.organization, s.region, s.region_text,
  s.prefecture, s.municipality,
  case v.intake_kind when 'dated' then '公募中' when 'rolling' then '公募中'
    when 'closed' then '受付終了' when 'announcement' then '予告'
    when 'existing_borrowers' then '受付終了' when 'unknown' then '不明'
    else s.application_status end as application_status,
  case when v.id is null then s.application_start_date else v.intake_start end as application_start_date,
  case when v.id is null then s.application_end_date else v.intake_end end as application_end_date,
  case v.intake_kind when 'rolling' then '随時受付'
    when 'existing_borrowers' then '新規受付終了。既存借入者の手続きは公式窓口へ確認'
    when 'closed' then '受付終了' when 'unknown' then null
    when 'dated' then v.intake_start::text || ' 〜 ' || v.intake_end::text
    when 'announcement' then '予告' else s.application_period_text end as application_period_text,
  case when v.id is null then s.deadline else null end as deadline,
  case when v.id is null then s.amount else coalesce(v.grant_amount_text, v.grant_max_yen::text || '円') end as amount,
  case when v.id is null then s.amount_text else coalesce(v.grant_amount_text, v.grant_max_yen::text || '円') end as amount_text,
  case when v.id is null then s.amount_max_yen else v.grant_max_yen end as amount_max_yen,
  case when v.id is null then s.subsidy_rate else v.grant_rate_text end as subsidy_rate,
  case when v.id is null then s.subsidy_rate_text else v.grant_rate_text end as subsidy_rate_text,
  case when v.id is null then s.target_entities else v.eligibility_text end as target_entities,
  case when v.id is null then s.target_entities_arr else null end as target_entities_arr,
  coalesce(v.eligible_expenses_text, s.target_expenses) as target_expenses,
  case when v.eligible_expenses_text is null then s.target_expenses_arr else null end as target_expenses_arr,
  s.purposes, s.industries, s.tags,
  case when v.id is null then s.summary else v.summary end as summary,
  s.official_url, s.source_url, s.fetched_at, s.imported_at, s.crawl_status, s.is_active, s.duplicate_of_id,
  case when verified.legacy_id is not null then verified.refs else coalesce((
    select jsonb_agg(ref order by ref->>'field', ref->>'url', ref->>'locator')
    from (
      select distinct jsonb_build_object('field', e.field, 'url', d.url, 'locator', e.locator) as ref
      from subsidy_core.evidence e
      join subsidy_core.snapshot b on b.id = e.snapshot_id
      join subsidy_core.document d on d.id = b.document_id
      where e.version_id = v.id
    ) evidence_refs
  ), '[]'::jsonb) end as source_evidence,
  v.eligible_loan_principal_max_yen, v.interest_period_text, verified.checked_at as official_checked_at
from public.subsidies s
left join subsidy_core.round r on r.legacy_id = s.id
left join subsidy_core.release_pointer p on p.round_id = r.id
left join subsidy_core.version v on v.id = p.version_id and v.round_id = r.id
left join subsidy_core.legacy_verification verified
  on v.id is null and verified.legacy_id = s.id
  and verified.facts_hash = sha256(convert_to(jsonb_build_array(
    s.id, s.title, s.official_url, s.organization, s.summary, s.application_status,
    s.application_start_date, s.application_end_date, s.application_period_text,
    s.deadline, s.amount, s.amount_text, s.amount_max_yen, s.subsidy_rate,
    s.subsidy_rate_text, s.target_entities, s.target_entities_arr,
    s.target_expenses, s.target_expenses_arr, s.source_url, s.fetched_at at time zone 'UTC',
    s.evidence->'official_check'
  )::text, 'UTF8'))
where s.crawl_status = 'published' and s.is_active and s.duplicate_of_id is null
  and concat_ws(' ', s.title, s.summary, s.organization)
      !~ '(申請練習用|練習用|ダミー|テスト|補助金の支払いはありません)';

notify pgrst, 'reload schema';
