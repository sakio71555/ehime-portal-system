begin;

create table public.portal_collection_reviews (
  id bigint generated always as identity primary key,
  legacy_id bigint not null references public.subsidies(id),
  round_id bigint not null references subsidy_core.round,
  base_version_id bigint not null,
  candidate_version_id bigint,
  parent_id bigint references public.portal_collection_reviews(id),
  fingerprint text not null,
  state text not null check (state in ('no_change','blocked','pending','revision_ready','returned','approved')),
  differences jsonb not null,
  sources jsonb not null,
  hold_reasons jsonb not null,
  revision_note text,
  decision_reason text,
  release_event_id bigint references subsidy_core.release_event,
  requested_by uuid not null references auth.users,
  decided_by uuid references auth.users,
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  decided_at timestamptz,
  unique (round_id, base_version_id, fingerprint),
  foreign key (round_id, base_version_id) references subsidy_core.version(round_id,id),
  foreign key (round_id, candidate_version_id) references subsidy_core.version(round_id,id),
  check ((state in ('pending','revision_ready','returned','approved')) = (candidate_version_id is not null)),
  check ((state = 'approved') = (release_event_id is not null))
);

create index portal_collection_reviews_round_latest on public.portal_collection_reviews(round_id, id desc);
alter table public.portal_collection_reviews enable row level security;
revoke all on public.portal_collection_reviews from public, anon, authenticated, service_role;
grant select on public.portal_collection_reviews to authenticated;
create policy portal_collection_reviewers_read on public.portal_collection_reviews
for select to authenticated using ((select portal_private.is_admin()));

grant usage on schema portal_private to service_role;

-- The collector can stage but never release. Only patch a small verified field
-- set by cloning the active version and retaining its other facts and citations.
create function portal_private.stage_collection_review(
  target bigint, actor uuid, parent bigint, note text, guidance boolean,
  observed jsonb, fresh_sources jsonb, issues jsonb
) returns bigint language plpgsql security definer set search_path = '' as $$
declare
  active_round bigint;
  base subsidy_core.version%rowtype;
  predecessor public.portal_collection_reviews%rowtype;
  facts jsonb;
  changes jsonb := '{}'::jsonb;
  reasons jsonb := issues;
  refs jsonb;
  changed_summary text;
  old_word text;
  new_word text;
  next_end date;
  next_amount bigint;
  next_period text;
  review_id bigint;
  candidate bigint;
  signature text;
begin
  if target not in (852, 1108) or
    not exists (select 1 from auth.users where id = actor and raw_app_meta_data->>'portal_role' = 'admin')
    then raise exception 'Invalid scope or reviewer'; end if;
  if jsonb_typeof(observed) is distinct from 'object' or jsonb_typeof(fresh_sources) is distinct from 'array'
    or jsonb_typeof(issues) is distinct from 'array' or jsonb_array_length(fresh_sources) > 20
    or jsonb_array_length(issues) > 12
    then raise exception 'Invalid collection result'; end if;
  if exists (select 1 from jsonb_array_elements(fresh_sources) x where
      coalesce(x->>'sha256','') !~ '^[a-f0-9]{64}$' or length(trim(coalesce(x->>'locator',''))) not between 1 and 200 or
      length(trim(coalesce(x->>'excerpt',''))) not between 1 and 2000 or
      (case when target=852 then coalesce(x->>'url','') not in (
        'https://www.city.imabari.ehime.jp/sangyou/startup/',
        'https://www.city.imabari.ehime.jp/sangyou/startup/siryo01.pdf?R802=')
      else coalesce(x->>'url','') not in (
        'https://www.town.matsuno.ehime.jp/uploaded/life/6250_9772_misc.pdf',
        'https://www.ehime-cgc.or.jp/news/2020-03/-9001730-089-931-2114.html') end))
    then raise exception 'Invalid official source'; end if;
  if (parent is not null and length(trim(coalesce(note,''))) not between 1 and 500)
    or (parent is null and (note is not null or guidance)) then raise exception 'Invalid revision'; end if;

  select r.id into strict active_round from subsidy_core.round r where r.legacy_id = target for update;
  select v.* into strict base from subsidy_core.release_pointer p join subsidy_core.version v on v.id = p.version_id
    where p.round_id = active_round;
  if parent is not null then
    select * into strict predecessor from public.portal_collection_reviews where id = parent and round_id = active_round;
    if predecessor.state not in ('returned','blocked') or predecessor.base_version_id <> base.id
      or exists (select 1 from public.portal_collection_reviews where round_id = active_round and id > parent)
      then raise exception 'Revision is no longer current'; end if;
  end if;

  facts := to_jsonb(base) - array['id','round_id','created_at'];
  changed_summary := base.summary;
  if jsonb_array_length(reasons) = 0 then
    if target = 852 then
      next_end := (observed->>'intake_end')::date;
      if base.intake_kind <> 'dated' or observed->>'both_rounds' is distinct from 'true'
        or next_end is null or next_end < base.intake_start
        or extract(year from next_end) <> extract(year from base.intake_start)
        then reasons := '["今治市の両募集枠と新しい締切を確認できません。"]'::jsonb;
      elsif next_end is distinct from base.intake_end then
        old_word := to_char(base.intake_end,'YYYY"年"FMMM"月"FMDD"日"');
        new_word := to_char(next_end,'YYYY"年"FMMM"月"FMDD"日"');
        if length(changed_summary) - length(replace(changed_summary,old_word,'')) <> length(old_word)
          then reasons := '["概要欄の旧締切を一意に確認できないため保留します。"]'::jsonb;
        else
          changed_summary := replace(changed_summary,old_word,new_word);
          changes := jsonb_build_object('intake_end',next_end);
        end if;
      end if;
    else
      next_amount := (observed->>'eligible_loan_principal_max_yen')::bigint;
      next_period := observed->>'interest_period_text';
      if base.intake_kind <> 'existing_borrowers' or observed->>'intake_kind' is distinct from 'existing_borrowers'
        or next_amount is null or next_amount <= 0
        or coalesce(next_period,'') !~ '^毎年[0-9]{1,2}月[0-9]{1,2}日から[0-9]{1,2}月[0-9]{1,2}日$'
        then reasons := '["借入元本・利子計算期間・既存借入者向けの根拠が揃っていません。"]'::jsonb;
      elsif next_amount is distinct from base.eligible_loan_principal_max_yen
        or not starts_with(replace(base.interest_period_text,'～','から'),next_period)
        then reasons := '["元本または利子計算期間に差分があります。概要との整合性を管理者が確認してください。"]'::jsonb;
      end if;
    end if;
    if guidance and jsonb_array_length(reasons) = 0 and
      strpos(changed_summary, '申請時期・手続きは自治体の公式情報で確認してください。') = 0
      then changed_summary := changed_summary || E'\n\n申請時期・手続きは自治体の公式情報で確認してください。';
    end if;
    if changed_summary is distinct from base.summary then changes := changes || jsonb_build_object('summary',changed_summary); end if;
  end if;

  if jsonb_array_length(reasons) > 0 then changes := '{}'::jsonb; end if;
  signature := md5(jsonb_build_object('parent',parent,'note',note,'guidance',guidance,'diff',changes,'issues',reasons,
    'proof',(select jsonb_agg(x - 'fetched_at' order by x->>'field',x->>'url',x->>'locator') from jsonb_array_elements(fresh_sources) x))::text);
  select id into review_id from public.portal_collection_reviews
    where round_id = active_round and base_version_id = base.id and fingerprint = signature;
  if found then return review_id; end if;

  if changes <> '{}'::jsonb then
    select coalesce(jsonb_agg(ref),'[]'::jsonb) into refs
    from (
      select jsonb_build_object('field',e.field,'url',d.url,'kind',d.kind,'sha256',s.sha256,'fetched_at',s.fetched_at,
        'storage_ref',s.storage_ref,'locator',e.locator,'excerpt',e.excerpt) ref
      from subsidy_core.evidence e join subsidy_core.snapshot s on s.id=e.snapshot_id
      join subsidy_core.document d on d.id=s.document_id
      where e.version_id=base.id and (e.field <> 'intake_end' or not changes ? 'intake_end')
    ) kept;
    refs := refs || coalesce((
      select jsonb_agg(x) from jsonb_array_elements(fresh_sources) x
      where changes ? (x->>'field')
    ),'[]'::jsonb);
    if (changes ? 'intake_end' and (
      (select count(distinct x->>'locator') from jsonb_array_elements(fresh_sources) x where x->>'field'='intake_end') < 4
      or (select count(distinct x->>'url') from jsonb_array_elements(fresh_sources) x where x->>'field'='intake_end') <> 2))
      or (changes ? 'summary' and not exists (select 1 from jsonb_array_elements(fresh_sources) x where x->>'field'='summary'))
      then raise exception 'Refreshed citations required'; end if;
    select jsonb_agg(ref) into refs from (
      select distinct on (ref->>'field',ref->>'url',ref->>'sha256',ref->>'locator') ref
      from jsonb_array_elements(refs) ref
      order by ref->>'field',ref->>'url',ref->>'sha256',ref->>'locator',ref->>'excerpt'
    ) unique_refs;
    candidate := subsidy_core.stage_candidate(active_round,facts || changes,refs);
  end if;

  insert into public.portal_collection_reviews (legacy_id,round_id,base_version_id,candidate_version_id,parent_id,
    fingerprint,state,differences,sources,hold_reasons,revision_note,requested_by)
  values (target,active_round,base.id,candidate,parent,signature,
    case when jsonb_array_length(reasons) > 0 then 'blocked' when candidate is null then 'no_change'
      when parent is not null then 'revision_ready' else 'pending' end,
    coalesce((select jsonb_object_agg(k,jsonb_build_object('before',facts->k,'after',val))
      from jsonb_each(changes) as change(k,val)),'{}'::jsonb),
    fresh_sources,reasons,note,actor) returning id into review_id;
  return review_id;
end
$$;

-- Only a current authenticated administrator can advance or release a review.
create function portal_private.decide_collection_review(review_id bigint, operation text, reason text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  row public.portal_collection_reviews%rowtype;
  event bigint;
begin
  if not portal_private.is_admin()
    or not exists (select 1 from auth.users where id = actor and raw_app_meta_data->>'portal_role'='admin')
    then raise exception 'Administrator required'; end if;
  if operation not in ('approve','return','resubmit') or operation is null or
    (operation='return' and length(trim(coalesce(reason,''))) not between 1 and 500)
    then raise exception 'Invalid review decision'; end if;
  select * into strict row from public.portal_collection_reviews where id=review_id;
  perform 1 from subsidy_core.round where id=row.round_id for update;
  select * into strict row from public.portal_collection_reviews where id=review_id for update;
  if not exists (select 1 from subsidy_core.release_pointer where round_id=row.round_id and version_id=row.base_version_id)
    or exists (select 1 from public.portal_collection_reviews where round_id=row.round_id and id>row.id)
    then raise exception 'Review is no longer current'; end if;
  if operation='resubmit' and row.state='revision_ready' then
    update public.portal_collection_reviews set state='pending', submitted_at=now() where id=review_id;
  elsif operation='return' and row.state='pending' then
    update public.portal_collection_reviews set state='returned',decision_reason=trim(reason),decided_by=actor,decided_at=now() where id=review_id;
  elsif operation='approve' and row.state='pending' then
    event := subsidy_core.release(row.candidate_version_id,actor,'管理画面で根拠と差分を手動確認', 'publish');
    update public.portal_collection_reviews set state='approved',release_event_id=event,decided_by=actor,decided_at=now() where id=review_id;
  else
    raise exception 'Review state does not allow this action';
  end if;
  return review_id;
end
$$;

create function public.portal_stage_collection_review(
  target bigint, actor uuid, parent bigint, note text, guidance boolean,
  observed jsonb, fresh_sources jsonb, issues jsonb
) returns bigint language sql set search_path = '' as $$
  select portal_private.stage_collection_review(target,actor,parent,note,guidance,observed,fresh_sources,issues)
$$;
create function public.portal_decide_collection_review(review_id bigint, operation text, reason text default null)
returns bigint language sql set search_path = '' as $$
  select portal_private.decide_collection_review(review_id,operation,reason)
$$;

revoke all on function portal_private.stage_collection_review(bigint,uuid,bigint,text,boolean,jsonb,jsonb,jsonb) from public, anon, authenticated, service_role;
revoke all on function public.portal_stage_collection_review(bigint,uuid,bigint,text,boolean,jsonb,jsonb,jsonb) from public, anon, authenticated, service_role;
revoke all on function portal_private.decide_collection_review(bigint,text,text) from public, anon, authenticated, service_role;
revoke all on function public.portal_decide_collection_review(bigint,text,text) from public, anon, authenticated, service_role;
grant execute on function portal_private.stage_collection_review(bigint,uuid,bigint,text,boolean,jsonb,jsonb,jsonb) to service_role;
grant execute on function public.portal_stage_collection_review(bigint,uuid,bigint,text,boolean,jsonb,jsonb,jsonb) to service_role;
grant execute on function portal_private.decide_collection_review(bigint,text,text) to authenticated;
grant execute on function public.portal_decide_collection_review(bigint,text,text) to authenticated;

commit;
