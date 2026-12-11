import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { setupStdioClient } from './fixtures/portal-mcp-client.mjs';
import { createFixtureSubsidyReader } from './fixtures/portal-subsidy-reader.mjs';
import { createSubsidyReadHandler } from './serve-subsidy-read-api.mjs';

const token = 'fixture-only-mcp-api-token-1234567890';
const observedAt = '2026-12-11T00:00:00.000Z';
const parseError = result => {
  assert.equal(result.isError, true);
  return JSON.parse(result.content[0].text).error.code;
};

async function withRest(handle, work, clientToken = token) {
  const rest = createServer(handle);
  rest.listen(0, '127.0.0.1');
  await once(rest, 'listening');
  const { client, transport } = setupStdioClient(`http://127.0.0.1:${rest.address().port}`, clientToken);
  try {
    await client.connect(transport);
    const call = (name, args) => client.callTool({ name, arguments: args }, { timeout: 12000 });
    await work(client, call);
  } finally {
    await client.close();
    await transport.close();
    await new Promise(resolve => rest.close(resolve));
  }
}

test('stdio advertises three read-only tools and validates arguments before calling REST', async () => {
  const requests = [];
  await withRest((req, res) => {
    requests.push({ method: req.method, authorization: req.headers.authorization, url: req.url });
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      data: [], meta: { observedAt, nextCursor: '200', private: 'remove me' }, internal: 'remove me',
    }));
  }, async (client, call) => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(tool => tool.name).sort(), ['get_source_evidence', 'get_subsidy_details', 'search_subsidies']);
    assert.ok(tools.every(tool => tool.annotations.readOnlyHint === true && tool.outputSchema));
    const badInputs = [
      ['get_subsidy_details', { id: '1/evidence' }],
      ['get_subsidy_details', { id: '9223372036854775808' }],
      ['get_source_evidence', { id: 2 }],
      ['get_source_evidence', { id: '2', url: 'https://example.test/' }],
      ['search_subsidies', { municipality: '対象外', limit: 1 }],
      ['search_subsidies', { limit: 51 }],
    ];
    for (const [name, args] of badInputs) assert.equal((await call(name, args)).isError, true);
    assert.equal(requests.length, 0);

    const q = '創業&status=closed';
    const found = await call('search_subsidies', { q, status: 'unconfirmed', cursor: '9007199254740993' });
    assert.deepEqual(found.structuredContent, { data: [], meta: { observedAt, nextCursor: '200' } });
    assert.deepEqual(JSON.parse(found.content[0].text), found.structuredContent);
    assert.equal(requests.length, 1);
    const [request] = requests;
    assert.equal(request.method, 'GET');
    assert.equal(request.authorization, `Bearer ${token}`);
    const url = new URL(request.url, 'http://127.0.0.1');
    assert.equal(url.pathname, '/v1/subsidies');
    assert.equal(url.searchParams.get('q'), q);
    assert.equal(url.searchParams.get('status'), 'unconfirmed');
    assert.equal(url.searchParams.get('cursor'), '9007199254740993');
  });
});

test('details carry only a documented grant rate with its matching evidence; search is unchanged', async () => {
  const rateRef = { field: 'grant_rate_text', url: 'https://example.test/guideline.pdf', locator: 'PDF 2ページ・補助率' };
  const official = { public_id: '1', grant_rate_text: '補助対象経費の2分の1',
    source_evidence: [{ ...rateRef, excerpt: 'not public' }, { ...rateRef, field: 'grant_max_yen' }] };
  const noRateProof = { ...official, public_id: '2',
    source_evidence: [{ ...rateRef, url: 'javascript:alert(1)' }, { ...rateRef, field: 'grant_max_yen' }] };
  const longRate = { ...official, public_id: '3', grant_rate_text: '条件あり'.repeat(120) };
  const reader = createFixtureSubsidyReader([official, noRateProof, longRate]);
  await withRest(createSubsidyReadHandler({ token, reader }), async (_client, call) => {
    const detail = (await call('get_subsidy_details', { id: '1' })).structuredContent.data;
    assert.equal(detail.grantRateText, '補助対象経費の2分の1');
    assert.deepEqual(detail.grantRateEvidence, [rateRef]);
    const evidence = (await call('get_source_evidence', { id: '1' })).structuredContent.data.evidence;
    assert.deepEqual(evidence.filter(ref => ref.field === 'grant_rate_text'), detail.grantRateEvidence);
    for (const id of ['2', '3']) {
      const detail = (await call('get_subsidy_details', { id })).structuredContent.data;
      assert.equal(detail.grantRateText, null);
      assert.deepEqual(detail.grantRateEvidence, []);
    }
    const list = (await call('search_subsidies', {})).structuredContent.data;
    assert.ok(list.every(row => !Object.hasOwn(row, 'grantRateText') && !Object.hasOwn(row, 'grantRateEvidence')));
  });
});

test('eligibility and expenses need independent evidence and match the evidence tool', async () => {
  const url = 'https://example.test/guideline.pdf';
  const eligible = { field: 'eligibility_text', url, locator: 'PDF 6ページ・交付対象者' };
  const expenses = { field: 'eligible_expenses_text', url, locator: 'PDF 7ページ・補助対象経費' };
  const documented = {
    public_id: '1', eligibility_text: '市内で新たに創業する個人・法人',
    eligible_expenses_text: '事業所の家賃、単価1万円以上の備品',
    source_evidence: [{ ...eligible, excerpt: 'not public' }, { ...expenses, excerpt: 'not public' }],
  };
  const onlyEligibility = { ...documented, public_id: '2', source_evidence: [eligible] };
  const onlyExpenses = { ...documented, public_id: '3', source_evidence: [expenses] };
  const legacy = { ...documented, public_id: '4', source_evidence: [] };
  const reader = createFixtureSubsidyReader([documented, onlyEligibility, onlyExpenses, legacy]);
  await withRest(createSubsidyReadHandler({ token, reader }), async (_client, call) => {
    for (const [id, hasEligibility, hasExpenses] of [['1', true, true], ['2', true, false], ['3', false, true], ['4', false, false]]) {
      const detail = (await call('get_subsidy_details', { id })).structuredContent.data;
      const evidence = (await call('get_source_evidence', { id })).structuredContent.data.evidence;
      assert.equal(detail.eligibilityText, hasEligibility ? documented.eligibility_text : null);
      assert.equal(detail.eligibleExpensesText, hasExpenses ? documented.eligible_expenses_text : null);
      assert.deepEqual(detail.eligibilityEvidence, hasEligibility ? [eligible] : []);
      assert.deepEqual(detail.eligibleExpensesEvidence, hasExpenses ? [expenses] : []);
      assert.deepEqual(evidence, [...detail.eligibilityEvidence, ...detail.eligibleExpensesEvidence]);
    }
    const list = (await call('search_subsidies', {})).structuredContent.data;
    assert.ok(list.every(row => !Object.hasOwn(row, 'eligibilityText') && !Object.hasOwn(row, 'eligibleExpensesText')));
  });
});

test('loan terms are separate from grant and application fields and require their own evidence', async () => {
  const url = 'https://example.test/guideline.pdf';
  const principal = { field: 'eligible_loan_principal_max_yen', url, locator: '第5条第2項' };
  const period = { field: 'interest_period_text', url, locator: '第5条第1項' };
  const row = {
    public_id: '1', application_status: '受付終了', grant_max_yen: '50000000',
    application_end_date: '2026-12-31', summary: '参考用の金額と期間',
    eligible_loan_principal_max_yen: '50000000', interest_period_text: '毎年1月1日から12月31日',
    source_evidence: [principal, period],
  };
  const reader = createFixtureSubsidyReader([
    row,
    { ...row, public_id: '2', source_evidence: [principal] },
    { ...row, public_id: '3', source_evidence: [period] },
    { ...row, public_id: '4', source_evidence: [] },
    { ...row, public_id: '5', eligible_loan_principal_max_yen: '9223372036854775808', interest_period_text: ' ' },
    { ...row, public_id: '6', eligible_loan_principal_max_yen: '9007199254740993' },
  ]);
  await withRest(createSubsidyReadHandler({ token, reader }), async (_client, call) => {
    for (const [id, yen, hasPeriod] of [
      ['1', '50000000', true], ['2', '50000000', false], ['3', null, true],
      ['4', null, false], ['5', null, false], ['6', '9007199254740993', true],
    ]) {
      const detail = (await call('get_subsidy_details', { id })).structuredContent.data;
      assert.equal(detail.eligibleLoanPrincipalMaxYen, yen);
      assert.deepEqual(detail.eligibleLoanPrincipalEvidence, yen ? [principal] : []);
      assert.equal(detail.interestPeriodText, hasPeriod ? row.interest_period_text : null);
      assert.deepEqual(detail.interestPeriodEvidence, hasPeriod ? [period] : []);
      assert.equal(detail.grantMaximumYen, null);
      assert.equal(detail.applicationEnd, null);
    }
    const refs = (await call('get_source_evidence', { id: '1' })).structuredContent.data.evidence;
    assert.deepEqual(refs, [principal, period]);
    const list = (await call('search_subsidies', {})).structuredContent.data;
    assert.ok(list.every(item =>
      !Object.hasOwn(item, 'eligibleLoanPrincipalMaxYen') && !Object.hasOwn(item, 'interestPeriodText')));
  });
});

test('stdio rejects redirects and invalid downstream responses without leaking the response or token', async () => {
  const seen = [];
  await withRest((req, res) => {
    const route = req.url;
    seen.push(route);
    const headers = { 'Content-Type': 'application/json' };
    if (route === '/v1/subsidies/1') return res.writeHead(302, { Location: '/should-not-follow' }).end();
    if (route === '/v1/subsidies/2') return res.writeHead(429, headers).end(token);
    if (route === '/v1/subsidies/3') return res.writeHead(503, headers).end(token);
    if (route === '/v1/subsidies/4') return res.writeHead(401, headers).end(token);
    if (route === '/v1/subsidies/5') return res.writeHead(200, headers).end(JSON.stringify({ unexpected: token }));
    if (route === '/v1/subsidies/6') return res.writeHead(200, headers).end('x'.repeat(1024 * 1024 + 1));
    return res.writeHead(404, headers).end(token);
  }, async (_client, call) => {
    const outcomes = ['temporarily_unavailable', 'rate_limit', 'temporarily_unavailable',
      'upstream_auth', 'temporarily_unavailable', 'temporarily_unavailable', 'not_found'];
    for (const [index, code] of outcomes.entries()) {
      const result = await call('get_subsidy_details', { id: String(index + 1) });
      assert.equal(parseError(result), code);
      assert.ok(!JSON.stringify(result).includes(token));
    }
    assert.equal(seen.length, outcomes.length);
    assert.ok(!seen.includes('/should-not-follow'));
  });
});

test('server startup rejects non-loopback or incomplete settings with no protocol output', () => {
  const script = fileURLToPath(new URL('./serve-subsidy-mcp.mjs', import.meta.url));
  for (const [origin, key] of [
    ['https://example.test:3181', token], ['http://127.0.0.1:3181/v1', token], ['http://127.0.0.1:3181', 'short'],
  ]) {
    const result = spawnSync(process.execPath, [script], {
      env: { PORTAL_MCP_API_ORIGIN: origin, PORTAL_READ_API_TOKEN: key }, encoding: 'utf8', timeout: 3000,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /loopback REST origin/);
    assert.equal(result.stdout, '');
    assert.ok(!result.stderr.includes(token));
  }
});
