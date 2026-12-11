\set ON_ERROR_STOP on
begin;
do $$ begin
  if current_database() <> 'review_restore' then raise exception 'Run only in the disposable review_restore database'; end if;
end $$;
select id as reviewer from auth.users where raw_app_meta_data->>'portal_role' = 'admin' limit 1 \gset
create temporary table review_fixture as
select jsonb_agg(jsonb_build_object('field',field,'url',url,'kind',kind,'locator',locator,
  'sha256',repeat('e',64),'fetched_at','2026-12-11T00:00:00Z','excerpt','隔離環境の検証候補')) as refs
from (values
  ('intake_end','https://www.city.imabari.ehime.jp/sangyou/startup/','official_page','今治公式・起業'),
  ('intake_end','https://www.city.imabari.ehime.jp/sangyou/startup/','official_page','今治公式・コンテスト'),
  ('intake_end','https://www.city.imabari.ehime.jp/sangyou/startup/siryo01.pdf?R802=','guideline','PDF・起業'),
  ('intake_end','https://www.city.imabari.ehime.jp/sangyou/startup/siryo01.pdf?R802=','guideline','PDF・コンテスト'),
  ('summary','https://www.city.imabari.ehime.jp/sangyou/startup/','official_page','今治公式・期限延長')
) as proof(field,url,kind,locator);
grant select on review_fixture to service_role;

set local role service_role;
select public.portal_stage_collection_review(852, :'reviewer', null, null, false,
  '{"intake_end":"2026-12-29","both_rounds":true}', (select refs from review_fixture), '[]') as draft \gset
reset role;
select set_config('request.jwt.claims', jsonb_build_object('role','authenticated','sub',:'reviewer',
  'app_metadata',jsonb_build_object('portal_role','admin'))::text, true) is not null as admin_claim \gset

do $$ begin
  if has_function_privilege('service_role','public.portal_decide_collection_review(bigint,text,text)','execute')
    or has_function_privilege('anon','public.portal_decide_collection_review(bigint,text,text)','execute')
    or has_table_privilege('authenticated','public.portal_collection_reviews','update')
    then raise exception 'Unexpected authority for a non-review operation'; end if;
  if (select application_end_date from public.portal_subsidies where id=852) <> '2026-12-28'::date
    then raise exception 'Staging changed the public deadline'; end if;
end $$;

set local role authenticated;
select public.portal_decide_collection_review(:'draft','return','期限案内を修正する') is not null as returned \gset
reset role;
set local role service_role;
select public.portal_stage_collection_review(852, :'reviewer', :'draft', '申請時期の注意を追記する', true,
  '{"intake_end":"2026-12-29","both_rounds":true}', (select refs from review_fixture), '[]') as revised \gset
reset role;
select id,state from public.portal_collection_reviews order by id;

set local role authenticated;
select public.portal_decide_collection_review(:'revised','resubmit',null) is not null as submitted \gset
reset role;

do $$ begin
  if (select application_end_date from public.portal_subsidies where id=852) <> '2026-12-28'::date
    then raise exception 'Resubmission changed the public deadline'; end if;
  if not exists (select 1 from public.portal_collection_reviews where state='returned' and decision_reason='期限案内を修正する')
    then raise exception 'Return history absent'; end if;
end $$;

set local role authenticated;
select public.portal_decide_collection_review(:'revised','approve',null) is not null as approved \gset
reset role;
do $$ begin
  if (select application_end_date from public.portal_subsidies where id=852) <> '2026-12-29'::date
    then raise exception 'Manual approval did not set the deadline'; end if;
  if not exists (select 1 from public.portal_subsidies where id=852 and summary like '%自治体の公式情報で確認%' and subsidy_rate_text is not null)
    then raise exception 'Approved facts or existing rate lost'; end if;
end $$;

select 'staging / return / resubmit / authenticated release checked' as result;
rollback;
