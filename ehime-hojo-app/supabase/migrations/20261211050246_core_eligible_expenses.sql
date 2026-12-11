alter table subsidy_core.version
  add column eligible_expenses_text text check (length(trim(eligible_expenses_text)) > 0);

alter table subsidy_core.evidence
  drop constraint evidence_field_check,
  add constraint evidence_field_check check (field in (
    'title','summary','intake_kind','intake_start','intake_end','interest_period_text',
    'eligible_loan_principal_max_yen','grant_max_yen','grant_amount_text','grant_rate_text',
    'eligibility_text','eligible_expenses_text'
  ));

create or replace function subsidy_core.stage_candidate(target_round bigint, facts jsonb, citations jsonb)
returns bigint language plpgsql set search_path = '' as $$
declare
  version_id bigint;
  source jsonb;
  doc_id bigint;
  snap_id bigint;
begin
  if jsonb_typeof(facts) is distinct from 'object' or jsonb_typeof(citations) is distinct from 'array'
     or jsonb_array_length(citations) not between 1 and 60 then
    raise exception 'Provide facts and 1 to 60 source references';
  end if;
  if exists (
    select k from jsonb_object_keys(facts) k where k not in (
      'title','summary','intake_kind','intake_start','intake_end','interest_period_text',
      'eligible_loan_principal_max_yen','grant_max_yen','grant_amount_text','grant_rate_text',
      'eligibility_text','eligible_expenses_text'
    )
  ) then raise exception 'Unknown candidate field'; end if;
  insert into subsidy_core.version (round_id,title,summary,intake_kind,intake_start,intake_end,
    interest_period_text,eligible_loan_principal_max_yen,grant_max_yen,grant_amount_text,grant_rate_text,
    eligibility_text,eligible_expenses_text)
  values (target_round, facts->>'title', coalesce(facts->>'summary',''),
    coalesce(facts->>'intake_kind','unknown'), (facts->>'intake_start')::date, (facts->>'intake_end')::date,
    facts->>'interest_period_text',(facts->>'eligible_loan_principal_max_yen')::bigint,
    (facts->>'grant_max_yen')::bigint,facts->>'grant_amount_text',facts->>'grant_rate_text',
    facts->>'eligibility_text',facts->>'eligible_expenses_text')
  returning id into version_id;
  for source in select value from jsonb_array_elements(citations)
  loop
    if not facts ? (source->>'field') then raise exception 'Citation has no corresponding fact'; end if;
    insert into subsidy_core.document(url,kind) values (source->>'url',source->>'kind')
      on conflict(url) do nothing;
    select id into strict doc_id from subsidy_core.document where url = source->>'url' and kind = source->>'kind';
    insert into subsidy_core.snapshot(document_id,sha256,fetched_at,storage_ref)
      values (doc_id,source->>'sha256',(source->>'fetched_at')::timestamptz,source->>'storage_ref')
      on conflict(document_id,sha256) do nothing;
    select id into strict snap_id from subsidy_core.snapshot where document_id = doc_id and sha256 = source->>'sha256';
    insert into subsidy_core.evidence (version_id,field,snapshot_id,locator,excerpt)
      values (version_id,source->>'field',snap_id,source->>'locator',source->>'excerpt');
  end loop;
  return version_id;
end
$$;

create or replace view subsidy_core.publication_preview as
select r.legacy_id, v.id as version_id, v.title, v.summary, v.intake_kind,
       v.intake_start, v.intake_end, v.grant_max_yen, v.grant_amount_text,
       v.grant_rate_text, v.eligibility_text, v.interest_period_text,
       v.eligible_loan_principal_max_yen, v.eligible_expenses_text
from subsidy_core.round r
join subsidy_core.version v on v.round_id = r.id
join public.portal_subsidies legacy on legacy.id = r.legacy_id;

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
  coalesce((
    select jsonb_agg(ref order by ref->>'field', ref->>'url', ref->>'locator')
    from (
      select distinct jsonb_build_object('field', e.field, 'url', d.url, 'locator', e.locator) as ref
      from subsidy_core.evidence e
      join subsidy_core.snapshot b on b.id = e.snapshot_id
      join subsidy_core.document d on d.id = b.document_id
      where e.version_id = v.id
    ) evidence_refs
  ), '[]'::jsonb) as source_evidence
from public.subsidies s
left join subsidy_core.round r on r.legacy_id = s.id
left join subsidy_core.release_pointer p on p.round_id = r.id
left join subsidy_core.version v on v.id = p.version_id and v.round_id = r.id
where s.crawl_status = 'published' and s.is_active and s.duplicate_of_id is null
  and concat_ws(' ', s.title, s.summary, s.organization)
      !~ '(申請練習用|練習用|ダミー|テスト|補助金の支払いはありません)';
