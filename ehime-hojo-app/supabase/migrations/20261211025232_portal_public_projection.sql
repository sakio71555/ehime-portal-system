-- Explicit, read-only projections. The owner can read base rows; the view predicates
-- are therefore the public access boundary, independently of the caller's role.
create view public.portal_subsidies with (security_barrier = true) as
select id, title, organization, region, region_text, prefecture, municipality,
       application_status, application_start_date, application_end_date,
       application_period_text, deadline, amount, amount_text, amount_max_yen::bigint as amount_max_yen,
       subsidy_rate, subsidy_rate_text, target_entities, target_entities_arr,
       target_expenses, target_expenses_arr, purposes, industries, tags, summary,
       official_url, source_url, fetched_at, imported_at, crawl_status, is_active, duplicate_of_id
from public.subsidies
where crawl_status = 'published' and is_active and duplicate_of_id is null
  and concat_ws(' ', title, summary, organization)
      !~ '(申請練習用|練習用|ダミー|テスト|補助金の支払いはありません)';

create view public.portal_columns with (security_barrier = true) as
select id, title, slug, category, seo_title, meta_description, content,
       thumbnail_url, thumbnail_text, published_at, created_at, is_published,
       to_jsonb(c)->>'reviewed_at' as reviewed_at,
       to_jsonb(c)->>'updated_at' as updated_at,
       case to_jsonb(c)->'append_site_name'
         when 'false'::jsonb then false when 'true'::jsonb then true
       end as append_site_name
from public.columns c
where is_published;

create view public.portal_experts with (security_barrier = true) as
select id, name, qualification, area, specialties, avatar_url,
       website_url, description, created_at, is_active
from public.experts where is_active;

create view public.portal_expert_articles with (security_barrier = true) as
select id, expert_id, title, slug, summary, lead_text, content_json, content_html,
       closing_text, main_image_url, meta_title, meta_description, generation_mode,
       verification_status, status, is_active, published_at, created_at, updated_at
from public.expert_articles where status = 'published' and is_active;

create view public.portal_expert_article_subsidies with (security_barrier = true) as
select l.expert_article_id, l.subsidy_id, l.sort_order, l.note
from public.expert_article_subsidies l
join public.portal_expert_articles a on a.id = l.expert_article_id
join public.portal_subsidies s on s.id = l.subsidy_id;

revoke all on public.portal_subsidies, public.portal_columns, public.portal_experts,
  public.portal_expert_articles, public.portal_expert_article_subsidies
  from public, anon, authenticated;
grant select on public.portal_subsidies, public.portal_columns, public.portal_experts,
  public.portal_expert_articles, public.portal_expert_article_subsidies
  to anon, authenticated;
