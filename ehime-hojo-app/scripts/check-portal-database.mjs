import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Audit a disposable database only; no Supabase project is contacted.
const { PGlite } = await import(process.env.PORTAL_PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const scalar = async sql => Object.values((await db.query(sql)).rows[0])[0];
const adminId = '11111111-1111-4111-8111-111111111111';

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key, raw_app_meta_data jsonb not null);
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims',true), ''), '{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as
      $$ select (auth.jwt()->>'sub')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    create schema storage;
    create table storage.objects (bucket_id text);
    alter table storage.objects enable row level security;
    grant usage on schema storage to anon, authenticated;
    grant insert on storage.objects to anon, authenticated;
    create policy fixture_storage_write on storage.objects for insert to anon, authenticated with check (true);
  `);
  await db.exec(await readFile(new URL('./fixtures/portal-base-schema.sql', import.meta.url), 'utf8'));
  for (const filename of [
    '202605131906_add_experts_is_active.sql',
    '202605140900_enable_rls_and_explicit_grants.sql',
    '20260524_create_expert_articles.sql',
    '20260715111719_add_quality_review_to_columns.sql',
    '20261211025232_portal_public_projection.sql',
    '20261211025233_portal_admin_boundary.sql',
    '20261211025240_subsidy_core_ledger.sql',
    '20261211050246_core_eligible_expenses.sql',
    '20261211054937_expose_approved_loan_terms.sql',
  ]) {
    try {
      await db.exec(await readFile(new URL('../supabase/migrations/' + filename, import.meta.url), 'utf8'));
    } catch (error) { throw new Error(`${filename}: ${error.message}`, { cause: error }); }
  }

  await db.exec(`
    insert into auth.users values ('${adminId}', '{"portal_role":"admin"}');
    insert into subsidies (id,title,amount_max_yen,application_end_date,crawl_status,is_active) values
      (1108,'旧版',50000000,'2026-12-31','published',true),(2,'下書き',null,null,'draft',false),
      (3,'申請練習用',null,null,'published',true);
    update subsidies set target_expenses = '旧版の経費', target_expenses_arr = array['旧版の経費'] where id = 1108;
    insert into columns (id,title,slug,is_published,quality_review) values
      (1,'公開','readable',true,'{"private":true}'),(2,'下書き','hidden',false,'{}');
    insert into subsidy_core.program (jurisdiction_code,organization,program_key,name)
      values ('38584','松野町','interest-support','利子補給');
    insert into subsidy_core.round (program_id,legacy_id,fiscal_year,round_key)
      values (1,1108,2020,'existing-borrowers');
    insert into subsidy_core.document (url,kind)
      values ('https://www.town.matsuno.ehime.jp/uploaded/life/6250_9772_misc.pdf','guideline');
    insert into subsidy_core.snapshot (document_id,sha256,fetched_at) values (1,repeat('a',64),now());
    insert into subsidy_core.version (round_id,title,intake_kind,interest_period_text,eligible_loan_principal_max_yen)
      values (1,'利子補給（既存借入者向け）','existing_borrowers','毎年1月1日から12月31日',50000000);
    insert into subsidy_core.evidence values (1,'title',1,'第1条','利子の補給');
    insert into subsidy_review_inbox (subsidy_id,source_url,kind,sha256,state,candidate)
      values (1108,'https://example.test/official','jgrants',repeat('b',64),'pending','{}');
  `);

  await db.exec('set role anon');
  assert.equal(await scalar('select count(*)::int from portal_subsidies'), 1);
  assert.equal(await scalar('select count(*)::int from portal_columns'), 1);
  await assert.rejects(db.query('select quality_review from portal_columns'), /does not exist/);
  await assert.rejects(db.query('select quality_review from columns'), /permission denied/);
  await assert.rejects(db.query('select * from subsidy_core.version'), /permission denied/);
  await assert.rejects(db.query("insert into storage.objects values ('column-images')"), /row-level security/);
  await db.exec("insert into storage.objects values ('other-bucket')");
  await db.exec('reset role; set role authenticated');
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({ sub: adminId, user_metadata: { portal_role: 'admin' } }),
  ]);
  assert.equal(await scalar('select count(*)::int from portal_columns'), 1);
  assert.equal(await scalar('select count(*)::int from columns'), 0);
  assert.equal((await db.query("update columns set title='変更' where id=1 returning id")).rows.length, 0);
  assert.equal(await scalar('select count(*)::int from subsidy_review_inbox'), 0);
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({ sub: adminId, app_metadata: { portal_role: 'admin' } }),
  ]);
  assert.equal(await scalar('select count(*)::int from columns'), 2);
  assert.equal(await scalar('select count(*)::int from subsidy_review_inbox'), 1);
  assert.equal((await db.query('update subsidy_review_inbox set reviewed_at=now() returning id')).rows.length, 1);
  await assert.rejects(db.query("update subsidy_review_inbox set candidate='{\"changed\":true}'"), /permission denied/);
  await db.exec("insert into storage.objects values ('column-images')");
  await db.exec('reset role; set role service_role');
  await assert.rejects(db.query(`select subsidy_core.release(1,'${adminId}','review')`), /permission denied/);
  await db.exec('reset role');

  assert.equal(await scalar('select pg_typeof(amount_max_yen)::text from subsidies where id = 1108'), 'integer');
  assert.equal(await scalar('select pg_typeof(amount_max_yen)::text from portal_subsidies'), 'bigint');
  assert.equal(await scalar('select amount_max_yen::int from portal_subsidies'), 50_000_000);
  assert.equal(await scalar('select eligible_loan_principal_max_yen from portal_subsidies'), null);
  assert.equal(await scalar('select interest_period_text from portal_subsidies'), null);
  await assert.rejects(db.query(`select subsidy_core.release(1,'${adminId}','review')`), /Evidence required/);
  await db.exec(`
    insert into subsidy_core.evidence values
      (1,'intake_kind',1,'第4条','対象融資を利用した事業者'),
      (1,'interest_period_text',1,'第5条','支払うべき利子の期間'),
      (1,'eligible_loan_principal_max_yen',1,'第5条第2項','対象となる融資限度額');
    select subsidy_core.release(1,'${adminId}','公式要綱を確認');
  `);
  const { rows: [release] } = await db.query('select * from portal_subsidies');
  assert.equal(Number(release.id), 1108);
  assert.equal(release.amount_max_yen, null);
  assert.equal(release.application_end_date, null);
  assert.equal(Number(release.eligible_loan_principal_max_yen), 50_000_000);
  assert.equal(release.interest_period_text, '毎年1月1日から12月31日');
  assert.equal(release.application_status, '受付終了');
  assert.equal(release.source_evidence.length, 4);
  assert.equal(Object.hasOwn(release.source_evidence[0], 'excerpt'), false);
  await db.exec('set role anon');
  assert.equal(await scalar('select eligible_loan_principal_max_yen::text from portal_subsidies'), '50000000');
  assert.equal(await scalar('select interest_period_text from portal_subsidies'), '毎年1月1日から12月31日');
  await db.exec('reset role');
  await db.exec('set role service_role');
  const secondFacts = { title: '見直し版', intake_kind: 'unknown', grant_max_yen: 3_000_000_000,
    eligibility_text: '確認済みの対象者', eligible_expenses_text: '確認済みの経費' };
  const citations = [{
    url: 'https://example.test/amendment', kind: 'notice', sha256: 'c'.repeat(64),
    fetched_at: '2026-12-11T03:00:00Z', field: 'title', locator: '見出し', excerpt: '見直し版',
  }, {
    url: 'https://example.test/amendment', kind: 'notice', sha256: 'c'.repeat(64),
    fetched_at: '2026-12-11T03:00:00Z', field: 'eligibility_text', locator: '対象者', excerpt: '確認済みの対象者',
  }, {
    url: 'https://example.test/amendment', kind: 'notice', sha256: 'c'.repeat(64),
    fetched_at: '2026-12-11T03:00:00Z', field: 'grant_max_yen', locator: '上限', excerpt: '30億円',
  }];
  const {rows: [staged]} = await db.query('select subsidy_core.stage_candidate(1,$1::jsonb,$2::jsonb) as id',
    [JSON.stringify(secondFacts), JSON.stringify(citations)]);
  assert.equal(await scalar('select count(*)::int from subsidy_core.version'), 2);
  await db.exec('reset role');
  assert.equal(await scalar('select title from portal_subsidies'), '利子補給（既存借入者向け）');
  assert.equal(await scalar('select target_expenses from portal_subsidies'), '旧版の経費');
  await assert.rejects(db.query('select subsidy_core.release($1,$2,$3)', [staged.id, adminId, '根拠確認']),
    /Evidence required for eligible_expenses_text/);
  const expenseCitation = { ...citations[0], field: 'eligible_expenses_text', locator: '対象経費', excerpt: '確認済みの経費' };
  const { rows: [corrected] } = await db.query('select subsidy_core.stage_candidate(1,$1::jsonb,$2::jsonb) as id',
    [JSON.stringify(secondFacts), JSON.stringify([...citations, expenseCitation])]);
  await db.query('select subsidy_core.release($1,$2,$3)', [corrected.id, adminId, '第2版の確認']);
  assert.equal(await scalar('select title from portal_subsidies'), '見直し版');
  assert.equal(await scalar('select target_entities from portal_subsidies'), '確認済みの対象者');
  assert.equal(await scalar('select target_expenses from portal_subsidies'), '確認済みの経費');
  assert.equal(await scalar('select target_expenses_arr from portal_subsidies'), null);
  assert.equal(await scalar('select amount_max_yen::text from portal_subsidies'), '3000000000');
  assert.equal(await scalar('select eligible_loan_principal_max_yen from portal_subsidies'), null);
  assert.equal(await scalar('select interest_period_text from portal_subsidies'), null);
  assert.equal(await scalar("select source_evidence @> '[{\"field\":\"eligible_expenses_text\"}]'::jsonb from portal_subsidies"), true);
  await db.query('select subsidy_core.release(1,$1,$2,$3)', [adminId, '前版に戻す', 'rollback']);
  assert.equal(await scalar('select title from portal_subsidies'), '利子補給（既存借入者向け）');
  assert.equal(await scalar('select target_expenses from portal_subsidies'), '旧版の経費');
  await db.query(`select subsidy_core.restore_legacy(1,'${adminId}','戻し方の試験')`);
  assert.equal(await scalar('select amount_max_yen::int from portal_subsidies'), 50_000_000);
  assert.equal(await scalar('select eligible_loan_principal_max_yen from portal_subsidies'), null);
  assert.equal(await scalar('select interest_period_text from portal_subsidies'), null);
  assert.equal(await scalar('select count(*)::int from subsidy_core.release_event'), 4);
  assert.equal(await scalar('select count(*)::int from subsidy_core.version'), 3);
  console.log('PASS: public grants, role boundaries, evidence gate, stable ID, and rollback');
} finally {
  await db.close();
}
