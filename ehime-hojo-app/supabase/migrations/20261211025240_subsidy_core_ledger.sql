create schema subsidy_core;
revoke all on schema subsidy_core from public, anon, authenticated;
grant usage on schema subsidy_core to service_role;

create table subsidy_core.program (
  id bigint generated always as identity primary key,
  jurisdiction_code text not null check (length(trim(jurisdiction_code)) > 0),
  organization text not null,
  program_key text not null unique,
  name text not null
);

create table subsidy_core.round (
  id bigint generated always as identity primary key,
  program_id bigint not null references subsidy_core.program,
  legacy_id bigint unique references public.subsidies(id) on delete set null,
  fiscal_year integer,
  round_key text not null,
  unique (program_id, round_key)
);

create table subsidy_core.document (
  id bigint generated always as identity primary key,
  url text not null unique check (url ~ '^https://[^[:space:]]+$'),
  kind text not null check (kind in ('official_page','guideline','notice','official_api'))
);

create table subsidy_core.snapshot (
  id bigint generated always as identity primary key,
  document_id bigint not null references subsidy_core.document,
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  fetched_at timestamptz not null,
  storage_ref text,
  unique (document_id, sha256)
);

create table subsidy_core.version (
  id bigint generated always as identity primary key,
  round_id bigint not null references subsidy_core.round,
  created_at timestamptz not null default now(),
  title text not null check (length(trim(title)) > 0),
  summary text not null default '',
  intake_kind text not null check (intake_kind in ('dated','rolling','closed','announcement','existing_borrowers','unknown')),
  intake_start date,
  intake_end date,
  interest_period_text text,
  eligible_loan_principal_max_yen bigint check (eligible_loan_principal_max_yen > 0),
  grant_max_yen bigint check (grant_max_yen > 0),
  grant_amount_text text,
  grant_rate_text text,
  eligibility_text text,
  unique (round_id, id),
  check (intake_start is null or intake_end is null or intake_start <= intake_end),
  check (intake_kind <> 'dated' or (intake_start is not null and intake_end is not null)),
  check (intake_kind not in ('unknown','existing_borrowers','rolling') or
    (intake_start is null and intake_end is null))
);

create table subsidy_core.evidence (
  version_id bigint not null references subsidy_core.version,
  field text not null check (field in (
    'title','summary','intake_kind','intake_start','intake_end','interest_period_text',
    'eligible_loan_principal_max_yen','grant_max_yen','grant_amount_text','grant_rate_text','eligibility_text'
  )),
  snapshot_id bigint not null references subsidy_core.snapshot,
  locator text not null check (length(trim(locator)) > 0),
  excerpt text not null check (length(trim(excerpt)) between 1 and 2000),
  primary key (version_id, field, snapshot_id, locator)
);

create table subsidy_core.release_event (
  id bigint generated always as identity primary key,
  round_id bigint not null,
  version_id bigint not null,
  prior_version_id bigint,
  reviewer_id uuid not null references auth.users(id),
  action text not null check (action in ('publish','rollback','restore_legacy')),
  note text not null check (length(trim(note)) > 0),
  created_at timestamptz not null default now(),
  foreign key (round_id, version_id) references subsidy_core.version(round_id,id),
  foreign key (round_id, prior_version_id) references subsidy_core.version(round_id,id)
);

create table subsidy_core.release_pointer (
  round_id bigint primary key,
  version_id bigint not null,
  foreign key (round_id, version_id) references subsidy_core.version(round_id,id)
);

-- Candidate review inbox for the existing editor, strictly separate from public data.
create table public.subsidy_review_inbox (
  id bigint generated always as identity primary key,
  subsidy_id bigint not null references public.subsidies(id) on delete cascade,
  source_url text not null,
  kind text not null check (kind in ('jgrants','official_document')),
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  state text not null check (state in ('baseline','pending')),
  observed_at timestamptz not null default now(),
  reviewed_at timestamptz,
  previous jsonb not null default '{}'::jsonb,
  candidate jsonb not null
);
create index subsidy_review_inbox_lookup on public.subsidy_review_inbox
  (subsidy_id, source_url, kind, id desc);
alter table public.subsidy_review_inbox enable row level security;
revoke all on public.subsidy_review_inbox from public, anon, authenticated, service_role;
grant select on public.subsidy_review_inbox to authenticated, service_role;
grant update (reviewed_at) on public.subsidy_review_inbox to authenticated;
grant insert on public.subsidy_review_inbox to service_role;
grant usage on sequence public.subsidy_review_inbox_id_seq to service_role;
create policy admin_read_review_inbox on public.subsidy_review_inbox
for select to authenticated using ((select portal_private.is_admin()));
create policy admin_acknowledge_review_inbox on public.subsidy_review_inbox
for update to authenticated using ((select portal_private.is_admin()) and state = 'pending')
with check ((select portal_private.is_admin()) and state = 'pending');

grant select on all tables in schema subsidy_core to service_role;
grant insert on subsidy_core.program, subsidy_core.round, subsidy_core.document,
  subsidy_core.snapshot, subsidy_core.version, subsidy_core.evidence to service_role;
grant usage on all sequences in schema subsidy_core to service_role;

-- An operator stages normalized fields plus a reference per asserted field.
-- This does not publish or write any legacy subsidy rows.
create function subsidy_core.stage_candidate(target_round bigint, facts jsonb, citations jsonb)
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
      'eligible_loan_principal_max_yen','grant_max_yen','grant_amount_text','grant_rate_text','eligibility_text'
    )
  ) then raise exception 'Unknown candidate field'; end if;
  insert into subsidy_core.version (round_id,title,summary,intake_kind,intake_start,intake_end,
    interest_period_text,eligible_loan_principal_max_yen,grant_max_yen,grant_amount_text,grant_rate_text,eligibility_text)
  values (target_round, facts->>'title', coalesce(facts->>'summary',''),
    coalesce(facts->>'intake_kind','unknown'), (facts->>'intake_start')::date, (facts->>'intake_end')::date,
    facts->>'interest_period_text',(facts->>'eligible_loan_principal_max_yen')::bigint,
    (facts->>'grant_max_yen')::bigint,facts->>'grant_amount_text',facts->>'grant_rate_text',facts->>'eligibility_text')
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
revoke all on function subsidy_core.stage_candidate(bigint,jsonb,jsonb) from public, anon, authenticated;
grant execute on function subsidy_core.stage_candidate(bigint,jsonb,jsonb) to service_role;

-- Release is an operator transaction, not an exposed RPC or a scraper privilege.
create function subsidy_core.release(
  target_version bigint, reviewer uuid, reason text, operation text default 'publish'
) returns bigint language plpgsql set search_path = '' as $$
declare
  v subsidy_core.version%rowtype;
  prior bigint;
  field_name text;
  event_id bigint;
begin
  if operation not in ('publish', 'rollback') then raise exception 'Unknown release action'; end if;
  if not exists (select 1 from auth.users u where u.id = reviewer
      and u.raw_app_meta_data->>'portal_role' = 'admin') then
    raise exception 'Administrator reviewer required';
  end if;
  select * into strict v from subsidy_core.version where id = target_version;
  perform id from subsidy_core.round where id = v.round_id for update;
  select version_id into prior from subsidy_core.release_pointer where round_id = v.round_id;
  if prior = target_version then raise exception 'Version already released'; end if;
  if operation = 'rollback' and not exists (
    select 1 from subsidy_core.release_event where round_id = v.round_id and version_id = target_version
  ) then raise exception 'Rollback requires a previously released version'; end if;
  for field_name in
    select key from pg_catalog.jsonb_each(pg_catalog.to_jsonb(v))
    where key not in ('id','round_id','created_at') and value not in ('null'::jsonb,'""'::jsonb)
      and not (key = 'intake_kind' and v.intake_kind = 'unknown')
  loop
    if not exists (select 1 from subsidy_core.evidence e where e.version_id = v.id and e.field = field_name) then
      raise exception 'Evidence required for %', field_name;
    end if;
  end loop;
  insert into subsidy_core.release_event (round_id,version_id,prior_version_id,reviewer_id,action,note)
    values (v.round_id,v.id,prior,reviewer,operation,reason) returning id into event_id;
  insert into subsidy_core.release_pointer (round_id,version_id) values (v.round_id,v.id)
    on conflict (round_id) do update set version_id = excluded.version_id;
  return event_id;
end
$$;
revoke all on function subsidy_core.release(bigint,uuid,text,text) from public, anon, authenticated, service_role;

create function subsidy_core.restore_legacy(target_round bigint, reviewer uuid, reason text)
returns bigint language plpgsql set search_path = '' as $$
declare prior bigint; event_id bigint;
begin
  if not exists (select 1 from auth.users u where u.id = reviewer
      and u.raw_app_meta_data->>'portal_role' = 'admin') then
    raise exception 'Administrator reviewer required';
  end if;
  perform id from subsidy_core.round where id = target_round for update;
  delete from subsidy_core.release_pointer where round_id = target_round returning version_id into strict prior;
  insert into subsidy_core.release_event (round_id,version_id,prior_version_id,reviewer_id,action,note)
    values (target_round,prior,prior,reviewer,'restore_legacy',reason) returning id into event_id;
  return event_id;
end
$$;
revoke all on function subsidy_core.restore_legacy(bigint,uuid,text) from public, anon, authenticated, service_role;

-- Internal shadow view: legacy identifiers and published eligibility are untouched.
create view subsidy_core.publication_preview as
select r.legacy_id, v.id as version_id, v.title, v.summary, v.intake_kind,
       v.intake_start, v.intake_end, v.grant_max_yen, v.grant_amount_text,
       v.grant_rate_text, v.eligibility_text, v.interest_period_text,
       v.eligible_loan_principal_max_yen
from subsidy_core.round r
join subsidy_core.version v on v.round_id = r.id
join public.portal_subsidies legacy on legacy.id = r.legacy_id;

-- A release is opt-in per existing URL, with the legacy projection as fallback.
-- Existing relations and route IDs do not depend on release status.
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
  s.target_expenses, s.target_expenses_arr, s.purposes, s.industries, s.tags,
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
left join subsidy_core.version v on v.id = p.version_id and v.round_id = p.round_id
where s.crawl_status = 'published' and s.is_active and s.duplicate_of_id is null
  and concat_ws(' ', s.title, s.summary, s.organization)
      !~ '(申請練習用|練習用|ダミー|テスト|補助金の支払いはありません)';
