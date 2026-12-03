import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import worker, { PART_FIRST_POST, checkoutRequest, checkoutSessionFields, parseReference, paymentFrom, verifyStripe } from './worker.mjs';

const PDFS = 'https://hillmanchan.com/downloads/ai-engineer-handbook/';
const POSTS = 'https://hillmanchan.com/handbook/ai-engineer';
const limiter = (allow) => ({ calls: [], async limit({ key }) { this.calls.push(key); return { success: allow(key, this.calls.length) }; } });

// A tiny stand-in for D1 that records the statements it runs and the values bound to them.
const fakeDb = () => ({
  runs: [],
  prepare(sql) {
    const db = this;
    return { sql, bind(...args) { return { sql, args, run: async () => { db.runs.push({ sql, args }); return {}; } }; } };
  },
});

test('PART_FIRST_POST is the first post of each Part in handbook.json, and the preface for part 0', () => {
  const book = JSON.parse(readFileSync(new URL('../../../portfolio/src/data/handbook.json', import.meta.url), 'utf8'));
  const expected = { 0: book.preface.slug };
  book.parts.forEach((part) => { expected[part.number] = part.topics[0].slug; });
  assert.equal(book.preface.slug, 'preface');
  assert.deepEqual(PART_FIRST_POST, expected);
});

test('old PDF links with a version query redirect to the right post', async (t) => {
  const origin = t.mock.method(globalThis, 'fetch', async () => new Response('%PDF'));
  const cases = [
    ['AI_Engineer_Handbook_03_Agents_EN.pdf?v=abc', `${POSTS}/function-calling-and-tool-use/en`],
    ['AI_Engineer_Handbook_03_Agents.pdf?v=abc', `${POSTS}/function-calling-and-tool-use`],
    ['AI_Engineer_Handbook_00_Intro.pdf', `${POSTS}/preface`],
    ['AI_Engineer_Handbook_00_Intro_EN.pdf', `${POSTS}/preface/en`],
    ['AI_Engineer_Handbook_02_LLM_RAG_EN.pdf', `${POSTS}/llm-fundamentals/en`],
    ['AI_Engineer_Handbook_07_Projects_EN.pdf', `${POSTS}/project-target/en`],
    ['AI_Engineer_Handbook_09_Project_Ideas.pdf', `${POSTS}/overview-choosing-projects-and-planning-the-order`],
    ['AI_Engineer_Handbook_10_Appendix_EN.pdf?v=1#page=4', `${POSTS}/glossary/en`],
  ];
  for (const [file, location] of cases) {
    const response = await worker.fetch(new Request(PDFS + file, { headers: { range: 'bytes=0-' } }), { DB: fakeDb() });
    assert.equal(response.status, 301, file);
    assert.equal(response.headers.get('location'), location, file);
    assert.equal(response.headers.get('cache-control'), 'public, max-age=86400');
  }
  assert.equal(origin.mock.callCount(), 0, 'no PDF is fetched from the origin');
});

test('folders that are not a handbook, including object property names, pass straight through', async (t) => {
  const origin = t.mock.method(globalThis, 'fetch', async () => new Response('origin'));
  for (const folder of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'other-handbook']) {
    const response = await worker.fetch(new Request(`https://hillmanchan.com/downloads/${folder}/AI_Engineer_Handbook_03_Agents.pdf`), {});
    assert.equal(response.status, 200, folder);
    assert.equal(await response.text(), 'origin', folder);
  }
  assert.equal(origin.mock.callCount(), 5);
});

test('unknown files under the old PDF folder redirect to the handbook home, and nothing is recorded', async (t) => {
  const origin = t.mock.method(globalThis, 'fetch', async () => new Response('%PDF'));
  const env = { DB: fakeDb() };
  for (const file of ['AI_Engineer_Handbook_11_Extra.pdf', 'AI_Engineer_Handbook_Full.pdf', 'notes.txt', '', 'sub/AI_Engineer_Handbook_03_Agents.pdf']) {
    const response = await worker.fetch(new Request(PDFS + file), env);
    assert.equal(response.status, 301, file);
    assert.equal(response.headers.get('location'), POSTS, file);
  }
  const head = await worker.fetch(new Request(`${PDFS}AI_Engineer_Handbook_05_Safety.pdf`, { method: 'HEAD' }), env);
  assert.equal(head.headers.get('location'), `${POSTS}/responsible-ai-practices`);
  assert.equal(env.DB.runs.length, 0, 'downloads are no longer counted');
  assert.equal(origin.mock.callCount(), 0);
});

test('parseReference reads post, preface, home and old part references', () => {
  assert.deepEqual(parseReference('ai-engineer__t01-1__zh'), { slug: 'ai-engineer', part: 1, topic: '1.1', lang: 'zh' });
  assert.deepEqual(parseReference('ai-engineer__p00__zh'), { slug: 'ai-engineer', part: 0, topic: null, lang: 'zh' });
  assert.deepEqual(parseReference('ai-engineer__p10__en'), { slug: 'ai-engineer', part: 10, topic: null, lang: 'en' });
  assert.deepEqual(parseReference('ai-engineer__t03-1__en'), { slug: 'ai-engineer', part: 3, topic: '3.1', lang: 'en' });
  assert.deepEqual(parseReference('ai-engineer__t10-4__zh'), { slug: 'ai-engineer', part: 10, topic: '10.4', lang: 'zh' });
  assert.deepEqual(parseReference('ai-engineer__t02-11__zh'), { slug: 'ai-engineer', part: 2, topic: '2.11', lang: 'zh' });
  assert.deepEqual(parseReference('ai-engineer__t00-0__zh'), { slug: 'ai-engineer', part: 0, topic: '0', lang: 'zh' });
  assert.deepEqual(parseReference('ai-engineer__home__zh'), { slug: 'ai-engineer', part: null, topic: 'home', lang: 'zh' });
  assert.deepEqual(parseReference('ai-engineer__p02__en'), { slug: 'ai-engineer', part: 2, topic: null, lang: 'en' });
  for (const text of ['ai-engineer__t3-1__zh', 'other__home__zh', 'ai-engineer__t99-99__en', 'ai-engineer__t03-0__en',
    'ai-engineer__t00-5__zh', 'ai-engineer__t11-1__zh', 'ai-engineer__p11__en', 'ai-engineer__p99__zh', '__proto____home__zh', 'constructor__home__zh', 'ai-engineer__t03-01__en', 'ai-engineer__t03__en', 'ai-engineer__t03-1__fr',
    'ai-engineer__home__', 'ai-engineer__p2__en', 'ai-engineer', '', 'x"; DROP TABLE', undefined, null, 42]) {
    assert.equal(parseReference(text), null, `reference ${String(text)}`);
  }
});

test('other paths pass straight through', async (t) => {
  const origin = t.mock.method(globalThis, 'fetch', async () => new Response('page'));
  const response = await worker.fetch(new Request('https://hillmanchan.com/handbook/ai-engineer'), {});
  assert.equal(await response.text(), 'page');
  assert.equal(origin.mock.callCount(), 1);
});

test('there is no stats endpoint: other handbook API paths are 404', async () => {
  const response = await worker.fetch(new Request('https://hillmanchan.com/api/handbook/stats'), {});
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
    session: 'cs_1', at: new Date(1_800_000_000_000).toISOString(), handbook: 'ai-engineer', part: 2, topic: null, lang: 'en',
    amount: 2000, currency: 'HKD', paymentLink: 'plink_a', livemode: 1,
  });
  assert.equal(paymentFrom(session({ metadata: {}, payment_link: 'plink_course' }), ['plink_a']), null);
  assert.equal(paymentFrom(session({ metadata: {} }), ['plink_a']).part, 2);
  assert.equal(paymentFrom(session({ payment_status: 'unpaid' }), []), null);
  assert.equal(paymentFrom(session({ client_reference_id: null }), []).part, null);
  assert.equal(paymentFrom(session({ client_reference_id: 'x"; DROP TABLE' }), []).part, null);
  assert.equal(paymentFrom(session({ client_reference_id: 'x"; DROP TABLE' }), []).topic, null);
  assert.equal(paymentFrom({ ...session(), type: 'charge.refunded' }, []), null);
});

test('payments carry the post they came from: topic and part', () => {
  const from = (reference) => paymentFrom(session({ client_reference_id: reference }), []);
  assert.deepEqual([from('ai-engineer__t03-1__en').part, from('ai-engineer__t03-1__en').topic, from('ai-engineer__t03-1__en').lang], [3, '3.1', 'en']);
  assert.deepEqual([from('ai-engineer__t00-0__zh').part, from('ai-engineer__t00-0__zh').topic], [0, '0']);
  assert.deepEqual([from('ai-engineer__home__zh').part, from('ai-engineer__home__zh').topic, from('ai-engineer__home__zh').lang], [null, 'home', 'zh']);
  assert.deepEqual([from('ai-engineer__p02__en').part, from('ai-engineer__p02__en').topic], [2, null]);
});

// The column -> bound value pairs of a recorded INSERT, read from its column list.
const inserted = ({ sql, args }) => {
  const columns = /\(([^)]*)\)\s*VALUES/.exec(sql)[1].split(',').map((name) => name.trim());
  return Object.fromEntries(columns.map((name, i) => [name, args[i]]));
};
const webhookPost = (body, extraHeaders = {}) => new Request('https://hillmanchan.com/api/handbook/stripe-webhook', { method: 'POST', body, headers: extraHeaders });
const signedNow = (event) => {
  const body = JSON.stringify({ ...event, created: Math.floor(Date.now() / 1000) });
  return webhookPost(body, { 'stripe-signature': sign(body, 'whsec_x', Math.floor(Date.now() / 1000)) });
};

test('the webhook stores part and topic for a post reference, and part with no topic for an old part reference', async () => {
  const env = { DB: fakeDb(), STRIPE_WEBHOOK_SECRET: 'whsec_x', HANDBOOK_PAYMENT_LINKS: '' };
  await worker.fetch(signedNow(session({ id: 'cs_t', client_reference_id: 'ai-engineer__t03-1__en' })), env);
  await worker.fetch(signedNow(session({ id: 'cs_p', client_reference_id: 'ai-engineer__p02__en' })), env);
  await worker.fetch(signedNow(session({ id: 'cs_h', client_reference_id: 'ai-engineer__home__zh' })), env);
  const [t, p, h] = env.DB.runs.map(inserted);
  assert.deepEqual([t.session_id, t.handbook, t.part, t.topic, t.lang], ['cs_t', 'ai-engineer', 3, '3.1', 'en']);
  assert.deepEqual([p.session_id, p.part, p.topic, p.lang], ['cs_p', 2, null, 'en']);
  assert.deepEqual([h.session_id, h.part, h.topic, h.lang], ['cs_h', null, 'home', 'zh']);
});

test('the webhook records a signed handbook payment once and rejects unsigned calls', async () => {
  const env = { DB: fakeDb(), STRIPE_WEBHOOK_SECRET: 'whsec_x', HANDBOOK_PAYMENT_LINKS: 'plink_a' };
  const body = JSON.stringify({ ...session(), created: Math.floor(Date.now() / 1000) });
  const url = 'https://hillmanchan.com/api/handbook/stripe-webhook';
  const bad = await worker.fetch(new Request(url, { method: 'POST', body }), env);
  assert.equal(bad.status, 400);
  const good = await worker.fetch(new Request(url, { method: 'POST', body, headers: { 'stripe-signature': sign(body, 'whsec_x', Math.floor(Date.now() / 1000)) } }), env);
  assert.deepEqual(await good.json(), { received: true, recorded: true });
  assert.match(env.DB.runs[0].sql, /INSERT OR IGNORE INTO payments/);
  const row = inserted(env.DB.runs[0]);
  assert.deepEqual([row.handbook, row.part, row.topic, row.lang, row.amount, row.currency], ['ai-engineer', 2, null, 'en', 2000, 'HKD']);
});

const CHECKOUT = 'https://hillmanchan.com/api/handbook/checkout';
const checkoutEnv = (extra) => ({ STRIPE_SECRET_KEY: 'rk_test_x', HANDBOOK_SUPPORT_PRODUCT: 'prod_support', CHECKOUT_LIMIT: limiter(() => true), ...extra });
const ask = (body, headers = {}) => new Request(CHECKOUT, {
  method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.7', ...headers },
});
const stripeReturns = (t, status, body) => t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

test('a checkout request needs a whole amount from HK$5 to HK$5000 and a handbook reference', () => {
  assert.deepEqual(checkoutRequest({ amount: 35, reference: 'ai-engineer__p02__en' }), { amount: 35, reference: 'ai-engineer__p02__en', slug: 'ai-engineer' });
  assert.equal(checkoutRequest({ amount: 5, reference: 'ai-engineer__p00__zh' }).amount, 5);
  assert.equal(checkoutRequest({ amount: 5000, reference: 'ai-engineer__p10__zh' }).amount, 5000);
  assert.deepEqual(checkoutRequest({ amount: 35, reference: 'ai-engineer__t03-1__en' }), { amount: 35, reference: 'ai-engineer__t03-1__en', slug: 'ai-engineer' });
  assert.deepEqual(checkoutRequest({ amount: 20, reference: 'ai-engineer__home__zh' }), { amount: 20, reference: 'ai-engineer__home__zh', slug: 'ai-engineer' });
  assert.equal(checkoutRequest({ amount: 20, reference: 'ai-engineer__t00-0__zh' }).slug, 'ai-engineer');
  for (const amount of [4, 5001, 0, -10, 12.5, '35', null, undefined, Number.NaN, Infinity]) {
    assert.equal(checkoutRequest({ amount, reference: 'ai-engineer__p02__en' }), null, `amount ${String(amount)}`);
  }
  for (const reference of [undefined, '', 'ai-engineer', 'other-book__p02__en', 'ai-engineer__p2__en', 'ai-engineer__p02__fr', 'x"; DROP TABLE',
    'ai-engineer__t3-1__zh', 'other__home__zh', 'other-book__t03-1__en', 'ai-engineer__home__fr', 42]) {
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
  // ?back=1 lets the handbook home send the reader back to the post they left for checkout.
  assert.equal(fields.cancel_url, 'https://hillmanchan.com/handbook/ai-engineer?back=1');
  assert.equal(fields.client_reference_id, 'ai-engineer__p02__en');
  // The webhooks tell handbook payments apart by this tag.
  assert.equal(fields['metadata[source]'], 'handbook');
  assert.equal(fields['payment_intent_data[metadata][source]'], 'handbook');
  assert.ok(Object.values(fields).every((value) => typeof value === 'string'));
});

test('cancel and success addresses are built from the handbook slug only, never from client input', () => {
  const order = checkoutRequest({ amount: 35, reference: 'ai-engineer__t03-1__en', returnPath: 'https://evil.example', cancel_url: 'https://evil.example' });
  const fields = checkoutSessionFields(order, 'prod_support');
  assert.equal(fields.cancel_url, 'https://hillmanchan.com/handbook/ai-engineer?back=1');
  assert.equal(fields.success_url, 'https://hillmanchan.com/handbook/ai-engineer?thanks=1');
});

test('checkout text says the handbook is free to read and never mentions downloading', () => {
  const fields = checkoutSessionFields({ amount: 35, reference: 'ai-engineer__t03-1__en', slug: 'ai-engineer' }, 'prod_support');
  assert.equal(fields['custom_text[submit][message]'], 'Optional one-off contribution. The handbook is free to read whether or not you pay.');
  assert.equal(fields.success_url, 'https://hillmanchan.com/handbook/ai-engineer?thanks=1');
  assert.equal(fields.client_reference_id, 'ai-engineer__t03-1__en');
  for (const value of Object.values(fields)) assert.doesNotMatch(value, /download|pdf/i);
});

test('a checkout from a post page opens a Stripe session with the post reference', async (t) => {
  const stripe = stripeReturns(t, 200, { id: 'cs_test_2', url: 'https://checkout.stripe.com/c/pay/cs_test_2' });
  for (const reference of ['ai-engineer__t03-1__en', 'ai-engineer__home__zh']) {
    const response = await worker.fetch(ask({ amount: 50, reference }), checkoutEnv());
    assert.equal(response.status, 200, reference);
  }
  assert.deepEqual(stripe.mock.calls.map(({ arguments: [, init] }) => new URLSearchParams(init.body).get('client_reference_id')),
    ['ai-engineer__t03-1__en', 'ai-engineer__home__zh']);
});

test('checkout creates a Stripe session with the secret key and returns its address', async (t) => {
  const stripe = stripeReturns(t, 200, { id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' });
  const response = await worker.fetch(ask({ amount: 35, reference: 'ai-engineer__p02__en' }), checkoutEnv());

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
  for (const body of [{ amount: 4, reference: 'ai-engineer__p02__en' }, { amount: 99999, reference: 'ai-engineer__p02__en' }, { amount: 4, reference: 'bad' }, 'not json', 'null']) {
    const response = await worker.fetch(ask(body), checkoutEnv());
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /HK\$5 to HK\$5,000/);
  }
  assert.equal(stripe.mock.callCount(), 0);
});

test('only POST opens a checkout', async (t) => {
  const stripe = stripeReturns(t, 200, { url: 'https://checkout.stripe.com/c/pay/x' });
  const response = await worker.fetch(new Request(CHECKOUT), checkoutEnv());
  assert.equal(response.status, 404);
  assert.equal(stripe.mock.callCount(), 0);
});

test('too many checkouts from one visitor get 429', async (t) => {
  const stripe = stripeReturns(t, 200, { url: 'https://checkout.stripe.com/c/pay/x' });
  const env = checkoutEnv({ CHECKOUT_LIMIT: limiter(() => false) });
  const response = await worker.fetch(ask({ amount: 35, reference: 'ai-engineer__p02__en' }), env);
  assert.equal(response.status, 429);
  assert.equal(stripe.mock.callCount(), 0);
  assert.deepEqual(env.CHECKOUT_LIMIT.calls, ['192.0.2.7']);
});

test('impossible topics or parts are refused with 400 without calling Stripe', async (t) => {
  const stripe = stripeReturns(t, 200, { url: 'https://checkout.stripe.com/c/pay/x' });
  for (const reference of ['ai-engineer__t99-99__en', 'ai-engineer__t03-0__en', 'ai-engineer__t00-5__zh', 'ai-engineer__p11__en', undefined, '', 'other-book__p02__en', 42]) {
    const response = await worker.fetch(ask({ amount: 35, reference }), checkoutEnv());
    assert.equal(response.status, 400, String(reference));
    // The amount was fine: the reader is told the page is out of date, not to change the amount.
    assert.equal((await response.json()).error, 'This support link is out of date. Please reload the page and try again.', String(reference));
  }
  assert.equal(stripe.mock.callCount(), 0);
});

test('a checkout limiter that throws lets the checkout through', async (t) => {
  t.mock.method(console, 'error', () => {});
  const stripe = stripeReturns(t, 200, { url: 'https://checkout.stripe.com/c/pay/x' });
  const broken = { limit: async () => { throw new Error('limiter down'); } };
  const response = await worker.fetch(ask({ amount: 35, reference: 'ai-engineer__t03-1__en' }), checkoutEnv({ CHECKOUT_LIMIT: broken }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { url: 'https://checkout.stripe.com/c/pay/x' });
  assert.equal(stripe.mock.callCount(), 1);
});

test('with no Stripe key configured, checkout says it is unavailable', async (t) => {
  const stripe = stripeReturns(t, 200, { url: 'https://checkout.stripe.com/c/pay/x' });
  const response = await worker.fetch(ask({ amount: 35, reference: 'ai-engineer__p02__en' }), checkoutEnv({ STRIPE_SECRET_KEY: undefined }));
  assert.equal(response.status, 503);
  const { error } = await response.json();
  assert.match(error, /free to read/);
  assert.doesNotMatch(error, /download|pdf/i);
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
    const response = await worker.fetch(ask(order), checkoutEnv());
    assert.equal(response.status, 502);
    const body = await response.json();
    assert.equal(body.url, undefined);
    assert.ok(!JSON.stringify(body).includes('rk_test_x'), 'Stripe error details never reach the reader');
  }
});
