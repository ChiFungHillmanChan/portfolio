import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import worker, { checkoutRequest, checkoutSessionFields, parseDownload, paymentFrom, verifyStripe } from './worker.mjs';

const PDF = 'https://hillmanchan.com/downloads/ai-engineer-handbook/AI_Engineer_Handbook_02_LLM_RAG_EN.pdf';
const ctx = () => {
  const pending = [];
  return { waitUntil: (p) => pending.push(p), settle: () => Promise.all(pending) };
};
const limiter = (allow) => ({ calls: [], async limit({ key }) { this.calls.push(key); return { success: allow(key, this.calls.length) }; } });

// A tiny stand-in for D1 that records the statements it runs.
const fakeDb = () => ({
  runs: [],
  prepare(sql) {
    const db = this;
    return { sql, bind(...args) { return { sql, args, run: async () => { db.runs.push({ sql, args }); return {}; } }; } };
  },
});

test('parses handbook PDF paths and ignores everything else', () => {
  assert.deepEqual(parseDownload('/downloads/ai-engineer-handbook/AI_Engineer_Handbook_00_Intro.pdf'),
    { handbook: 'ai-engineer', part: 0, lang: 'zh', file: 'AI_Engineer_Handbook_00_Intro.pdf' });
  assert.equal(parseDownload(new URL(PDF).pathname).lang, 'en');
  assert.equal(parseDownload(new URL(PDF).pathname).part, 2);
  assert.equal(parseDownload('/downloads/other/AI_Engineer_Handbook_01_Software.pdf'), null);
  assert.equal(parseDownload('/downloads/ai-engineer-handbook/notes.txt'), null);
  assert.equal(parseDownload('/downloads/ai-engineer-handbook/../x.pdf'), null);
});

test('a download is served from the origin and recorded once with a hashed visitor', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('%PDF', { status: 200, headers: { 'content-type': 'application/pdf' } }));
  const env = { DB: fakeDb(), IP_SALT: 'salt', DOWNLOAD_LIMIT: limiter(() => true), REQUEST_LIMIT: limiter(() => true) };
  const c = ctx();
  const response = await worker.fetch(new Request(PDF, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), env, c);
  await c.settle();
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '%PDF');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(env.DB.runs.length, 1);
  const [at, day, handbook, part, lang, visitor] = env.DB.runs[0].args;
  assert.equal(day, at.slice(0, 10));
  assert.deepEqual([handbook, part, lang], ['ai-engineer', 2, 'en']);
  assert.match(visitor, /^[0-9a-f]{24}$/);
  assert.ok(!JSON.stringify(env.DB.runs).includes('203.0.113.9'), 'the IP address is never stored');
  assert.match(env.DB.runs[0].sql, /WHERE NOT EXISTS/, 'repeat requests within the window are not counted again');
});

test('byte ranges after the first are served but not counted, and do not use the download limit', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('x', { status: 206 }));
  const env = { DB: fakeDb(), DOWNLOAD_LIMIT: limiter(() => false), REQUEST_LIMIT: limiter(() => true) };
  const c = ctx();
  const response = await worker.fetch(new Request(PDF, { headers: { range: 'bytes=65536-131071' } }), env, c);
  await c.settle();
  assert.equal(response.status, 206);
  assert.equal(env.DB.runs.length, 0);
  assert.equal(env.DOWNLOAD_LIMIT.calls.length, 0);
});

test('too many downloads from one visitor get 429 without touching the origin', async (t) => {
  const origin = t.mock.method(globalThis, 'fetch', async () => new Response('%PDF'));
  const env = { DB: fakeDb(), DOWNLOAD_LIMIT: limiter((_, n) => n <= 10), REQUEST_LIMIT: limiter(() => true) };
  const statuses = [];
  for (let i = 0; i < 12; i += 1) {
    const c = ctx();
    statuses.push((await worker.fetch(new Request(PDF, { headers: { 'cf-connecting-ip': '198.51.100.1' } }), env, c)).status);
    await c.settle();
  }
  assert.deepEqual(statuses.slice(10), [429, 429]);
  assert.equal(origin.mock.callCount(), 10);
  assert.ok(env.DOWNLOAD_LIMIT.calls.every((key) => key === '198.51.100.1'));
});

test('a broken limiter or database never blocks a download', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('%PDF'));
  const broken = { limit: async () => { throw new Error('down'); } };
  const env = { DB: { prepare() { throw new Error('db down'); } }, DOWNLOAD_LIMIT: broken, REQUEST_LIMIT: broken };
  const c = ctx();
  t.mock.method(console, 'error', () => {});
  const response = await worker.fetch(new Request(PDF), env, c);
  assert.equal(response.status, 200);
});

test('other paths pass straight through', async (t) => {
  const origin = t.mock.method(globalThis, 'fetch', async () => new Response('page'));
  const response = await worker.fetch(new Request('https://hillmanchan.com/handbook/ai-engineer'), {}, ctx());
  assert.equal(await response.text(), 'page');
  assert.equal(origin.mock.callCount(), 1);
});

test('there is no stats endpoint: other handbook API paths are 404', async () => {
  const response = await worker.fetch(new Request('https://hillmanchan.com/api/handbook/stats'), {}, ctx());
  assert.equal(response.status, 404);
});

const sign = (body, secret, t) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;

test('Stripe signatures are checked, including their age', async () => {
  const now = 1_800_000_000_000;
  const t = now / 1000;
  assert.equal(await verifyStripe('{}', sign('{}', 'whsec_x', t), 'whsec_x', now), true);
  assert.equal(await verifyStripe('{}', sign('{}', 'whsec_other', t), 'whsec_x', now), false);
  assert.equal(await verifyStripe('{"a":1}', sign('{}', 'whsec_x', t), 'whsec_x', now), false);
  assert.equal(await verifyStripe('{}', sign('{}', 'whsec_x', t - 600), 'whsec_x', now), false);
  assert.equal(await verifyStripe('{}', undefined, 'whsec_x', now), false);
});

const session = (extra) => ({
  type: 'checkout.session.completed',
  created: 1_800_000_000,
  data: { object: { id: 'cs_1', payment_status: 'paid', amount_total: 2000, currency: 'hkd', livemode: true, metadata: { source: 'handbook' }, payment_link: 'plink_a', client_reference_id: 'ai-engineer__p02__en', created: 1_800_000_000, ...extra } },
});

test('handbook payments are recognised with their part and language; others are ignored', () => {
  assert.deepEqual(paymentFrom(session(), []), {
    session: 'cs_1', at: new Date(1_800_000_000_000).toISOString(), handbook: 'ai-engineer', part: 2, lang: 'en',
    amount: 2000, currency: 'HKD', paymentLink: 'plink_a', livemode: 1,
  });
  assert.equal(paymentFrom(session({ metadata: {}, payment_link: 'plink_course' }), ['plink_a']), null);
  assert.equal(paymentFrom(session({ metadata: {} }), ['plink_a']).part, 2);
  assert.equal(paymentFrom(session({ payment_status: 'unpaid' }), []), null);
  assert.equal(paymentFrom(session({ client_reference_id: null }), []).part, null);
  assert.equal(paymentFrom(session({ client_reference_id: 'x"; DROP TABLE' }), []).part, null);
  assert.equal(paymentFrom({ ...session(), type: 'charge.refunded' }, []), null);
});

test('the webhook records a signed handbook payment once and rejects unsigned calls', async () => {
  const env = { DB: fakeDb(), STRIPE_WEBHOOK_SECRET: 'whsec_x', HANDBOOK_PAYMENT_LINKS: 'plink_a' };
  const body = JSON.stringify({ ...session(), created: Math.floor(Date.now() / 1000) });
  const url = 'https://hillmanchan.com/api/handbook/stripe-webhook';
  const bad = await worker.fetch(new Request(url, { method: 'POST', body }), env, ctx());
  assert.equal(bad.status, 400);
  const good = await worker.fetch(new Request(url, { method: 'POST', body, headers: { 'stripe-signature': sign(body, 'whsec_x', Math.floor(Date.now() / 1000)) } }), env, ctx());
  assert.deepEqual(await good.json(), { received: true, recorded: true });
  assert.match(env.DB.runs[0].sql, /INSERT OR IGNORE INTO payments/);
  assert.deepEqual(env.DB.runs[0].args.slice(2, 7), ['ai-engineer', 2, 'en', 2000, 'HKD']);
});

const CHECKOUT = 'https://hillmanchan.com/api/handbook/checkout';
const checkoutEnv = (extra) => ({ STRIPE_SECRET_KEY: 'rk_test_x', HANDBOOK_SUPPORT_PRODUCT: 'prod_support', CHECKOUT_LIMIT: limiter(() => true), ...extra });
const ask = (body, headers = {}) => new Request(CHECKOUT, {
  method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.7', ...headers },
});
const stripeReturns = (t, status, body) => t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

test('a checkout request needs a whole amount from HK$5 to HK$5000 and a handbook part reference', () => {
  assert.deepEqual(checkoutRequest({ amount: 35, reference: 'ai-engineer__p02__en' }), { amount: 35, reference: 'ai-engineer__p02__en', slug: 'ai-engineer' });
  assert.equal(checkoutRequest({ amount: 5, reference: 'ai-engineer__p00__zh' }).amount, 5);
  assert.equal(checkoutRequest({ amount: 5000, reference: 'ai-engineer__p10__zh' }).amount, 5000);
  for (const amount of [4, 5001, 0, -10, 12.5, '35', null, undefined, Number.NaN, Infinity]) {
    assert.equal(checkoutRequest({ amount, reference: 'ai-engineer__p02__en' }), null, `amount ${String(amount)}`);
  }
  for (const reference of [undefined, '', 'ai-engineer', 'other-book__p02__en', 'ai-engineer__p2__en', 'ai-engineer__p02__fr', 'x"; DROP TABLE']) {
    assert.equal(checkoutRequest({ amount: 35, reference }), null, `reference ${String(reference)}`);
  }
  assert.equal(checkoutRequest(null), null);
  assert.equal(checkoutRequest('35'), null);
});

test('the Stripe session charges exactly the amount typed, once, and comes back to the handbook page', () => {
  const fields = checkoutSessionFields({ amount: 35, reference: 'ai-engineer__p02__en', slug: 'ai-engineer' }, 'prod_support');
  assert.equal(fields.mode, 'payment');
  assert.equal(fields['line_items[0][quantity]'], '1');
  assert.equal(fields['line_items[0][price_data][currency]'], 'hkd');
  assert.equal(fields['line_items[0][price_data][unit_amount]'], '3500');
  assert.equal(fields['line_items[0][price_data][product]'], 'prod_support');
  assert.equal(fields.success_url, 'https://hillmanchan.com/handbook/ai-engineer?thanks=1');
  assert.equal(fields.cancel_url, 'https://hillmanchan.com/handbook/ai-engineer');
  assert.equal(fields.client_reference_id, 'ai-engineer__p02__en');
  // The webhooks tell handbook payments apart by this tag.
  assert.equal(fields['metadata[source]'], 'handbook');
  assert.equal(fields['payment_intent_data[metadata][source]'], 'handbook');
  assert.ok(Object.values(fields).every((value) => typeof value === 'string'));
});

test('checkout creates a Stripe session with the secret key and returns its address', async (t) => {
  const stripe = stripeReturns(t, 200, { id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' });
  const response = await worker.fetch(ask({ amount: 35, reference: 'ai-engineer__p02__en' }), checkoutEnv(), ctx());

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { url: 'https://checkout.stripe.com/c/pay/cs_test_1' });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(stripe.mock.callCount(), 1);
  const [url, init] = stripe.mock.calls[0].arguments;
  assert.equal(url, 'https://api.stripe.com/v1/checkout/sessions');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.authorization, 'Bearer rk_test_x');
  const sent = new URLSearchParams(init.body);
  assert.equal(sent.get('line_items[0][price_data][unit_amount]'), '3500');
  assert.equal(sent.get('client_reference_id'), 'ai-engineer__p02__en');
});

test('an amount outside HK$5 to HK$5000, or a body that is not JSON, is refused without calling Stripe', async (t) => {
  const stripe = stripeReturns(t, 200, { url: 'https://checkout.stripe.com/c/pay/x' });
  for (const body of [{ amount: 4, reference: 'ai-engineer__p02__en' }, { amount: 99999, reference: 'ai-engineer__p02__en' }, { amount: 35 }, 'not json']) {
    const response = await worker.fetch(ask(body), checkoutEnv(), ctx());
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /HK\$5 to HK\$5,000/);
  }
  assert.equal(stripe.mock.callCount(), 0);
});

test('only POST opens a checkout', async (t) => {
  const stripe = stripeReturns(t, 200, { url: 'https://checkout.stripe.com/c/pay/x' });
  const response = await worker.fetch(new Request(CHECKOUT), checkoutEnv(), ctx());
  assert.equal(response.status, 404);
  assert.equal(stripe.mock.callCount(), 0);
});

test('too many checkouts from one visitor get 429', async (t) => {
  const stripe = stripeReturns(t, 200, { url: 'https://checkout.stripe.com/c/pay/x' });
  const env = checkoutEnv({ CHECKOUT_LIMIT: limiter(() => false) });
  const response = await worker.fetch(ask({ amount: 35, reference: 'ai-engineer__p02__en' }), env, ctx());
  assert.equal(response.status, 429);
  assert.equal(stripe.mock.callCount(), 0);
  assert.deepEqual(env.CHECKOUT_LIMIT.calls, ['192.0.2.7']);
});

test('with no Stripe key configured, checkout says it is unavailable', async (t) => {
  const stripe = stripeReturns(t, 200, { url: 'https://checkout.stripe.com/c/pay/x' });
  const response = await worker.fetch(ask({ amount: 35, reference: 'ai-engineer__p02__en' }), checkoutEnv({ STRIPE_SECRET_KEY: undefined }), ctx());
  assert.equal(response.status, 503);
  assert.equal(stripe.mock.callCount(), 0);
});

test('a Stripe error, an unreachable Stripe, or an address that is not Stripe checkout is a 502', async (t) => {
  t.mock.method(console, 'error', () => {});
  const order = { amount: 35, reference: 'ai-engineer__p02__en' };
  const cases = [
    () => new Response(JSON.stringify({ error: { message: 'Invalid API Key provided: rk_test_x' } }), { status: 401 }),
    () => { throw new Error('network down'); },
    () => new Response(JSON.stringify({ url: 'https://evil.example/c/pay/x' }), { status: 200 }),
    () => new Response('<html>', { status: 200 }),
  ];
  for (const answer of cases) {
    t.mock.method(globalThis, 'fetch', async () => answer());
    const response = await worker.fetch(ask(order), checkoutEnv(), ctx());
    assert.equal(response.status, 502);
    const body = await response.json();
    assert.equal(body.url, undefined);
    assert.ok(!JSON.stringify(body).includes('rk_test_x'), 'Stripe error details never reach the reader');
  }
});
