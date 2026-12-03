/**
 * Cloudflare Worker for the AI Engineer Handbook on hillmanchan.com.
 *
 * - /downloads/<folder>/*: the handbook used to be published as PDFs here. It is now read on the
 *   site as posts, so every old PDF address answers 301 with the first post of the same Part
 *   (English files go to the post's /en page; anything else goes to the handbook home).
 * - /api/handbook/checkout: opens a Stripe Checkout for the amount a reader typed under "Customise".
 * - /api/handbook/stripe-webhook: Stripe checkout.session.completed events for the handbook's
 *   support payments, recorded in D1 with the post (topic) they came from.
 *
 * Bindings (wrangler.jsonc): DB (D1), CHECKOUT_LIMIT (rate limiting).
 * Secrets: STRIPE_WEBHOOK_SECRET, STRIPE_SECRET_KEY. There is no read API: query D1 with
 * wrangler (see README).
 */

// Old PDF folder -> the handbook's slug on the site (/handbook/<slug>).
export const HANDBOOKS = { 'ai-engineer-handbook': 'ai-engineer' };
const FILE = /^AI_Engineer_Handbook_(\d{2})_[A-Za-z_]+?(_EN)?\.pdf$/;
// Part number -> slug of that Part's first post (part 0, the intro booklet, is the preface).
// Copied from portfolio/src/data/handbook.json; a test checks they still match.
export const PART_FIRST_POST = {
  0: 'preface',
  1: 'python-for-ai',
  2: 'llm-fundamentals',
  3: 'function-calling-and-tool-use',
  4: 'llmops-fundamentals',
  5: 'responsible-ai-practices',
  6: 'ml-fundamentals-and-metrics',
  7: 'project-target',
  8: 'guide-to-answering-technical-questions',
  9: 'overview-choosing-projects-and-planning-the-order',
  10: 'glossary',
};
const STRIPE_TOLERANCE_S = 300;
// The site's client_reference_id: <slug>__t<NN>-<K>__<lang> for topic NN.K (the preface is
// t00-0), <slug>__home__<lang> for the handbook home, and the older <slug>__p<NN>__<lang>
// (one per Part) that Payment Links and checkouts opened before the switch still carry.
const REFERENCE = /^([a-z0-9-]+)__(?:p(\d{2})|t(\d{2})-(0|[1-9]\d?)|(home))__(zh|en)$/;
const SITE = 'https://hillmanchan.com';
const REDIRECT_CACHE = 'public, max-age=86400';
// "Customise": the reader types a whole number of Hong Kong dollars in this range.
export const SUPPORT_MIN = 5;
export const SUPPORT_MAX = 5000;
const AMOUNT_RULE = `Choose a whole amount from HK$${SUPPORT_MIN} to HK$${SUPPORT_MAX.toLocaleString('en-GB')}.`;
// A good amount with a reference the Worker does not know: the page was opened before a change.
const STALE_REFERENCE = 'This support link is out of date. Please reload the page and try again.';
const validAmount = (amount) => Number.isInteger(amount) && amount >= SUPPORT_MIN && amount <= SUPPORT_MAX;

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (text) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

// Compares two strings without leaking where they first differ.
async function sameSecret(given, expected) {
  if (!given || !expected) return false;
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// A limiter that is missing or fails lets the request through: availability beats counting.
async function allowed(limiter, key) {
  if (!limiter) return true;
  try {
    const { success } = await limiter.limit({ key });
    return success;
  } catch (error) {
    console.error('rate limiter failed', error && error.message);
    return true;
  }
}

// What a payment reference says, or null when it is not one of the handbook's:
// { slug, part (number, null for home), topic ('3.1', '0' for the preface, 'home', or null for
// the old per-Part form), lang }.
export function parseReference(text) {
  const match = REFERENCE.exec(typeof text === 'string' ? text : '');
  if (!match || !Object.values(HANDBOOKS).includes(match[1])) return null;
  const [, slug, oldPart, topicPart, index, home, lang] = match;
  if (home) return { slug, part: null, topic: 'home', lang };
  // Only Parts the handbook has: 0 (preface / intro) to 10.
  const part = Number(oldPart || topicPart);
  if (!Object.hasOwn(PART_FIRST_POST, part)) return null;
  if (oldPart) return { slug, part, topic: null, lang };
  // The preface is t00-0; every other post is topic 1 or later of its Part.
  if ((part === 0) !== (index === '0')) return null;
  return { slug, part, topic: part === 0 ? '0' : `${part}.${index}`, lang };
}

// Where an old PDF address now lives: the first post of its Part, or the handbook home.
export function redirectFor(pathname) {
  const match = /^\/downloads\/([^/]+)\/(.*)$/.exec(pathname);
  if (!match || !Object.hasOwn(HANDBOOKS, match[1])) return null;
  const home = `${SITE}/handbook/${HANDBOOKS[match[1]]}`;
  const file = FILE.exec(match[2]);
  const part = file ? Number(file[1]) : null;
  if (!file || !Object.hasOwn(PART_FIRST_POST, part)) return home;
  return `${home}/${PART_FIRST_POST[part]}${file[2] ? '/en' : ''}`;
}

// Stripe signs each event: header "t=<unix>,v1=<hex HMAC-SHA256 of `${t}.${body}`>".
export async function verifyStripe(body, header, secret, now) {
  if (!header || !secret) return false;
  const fields = header.split(',').map((part) => part.split('='));
  const t = (fields.find(([k]) => k === 't') || [])[1];
  const signatures = fields.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || signatures.length === 0 || Math.abs(now / 1000 - Number(t)) > STRIPE_TOLERANCE_S) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`)));
  for (const signature of signatures) {
    if (await sameSecret(signature, expected)) return true;
  }
  return false;
}

// Records a paid checkout from one of the handbook's support links. The site adds a
// client_reference_id (see REFERENCE) so a payment says which post and language it came with.
export function paymentFrom(event, handbookLinks) {
  if (!event || !['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) return null;
  const session = event.data && event.data.object;
  if (!session || session.payment_status !== 'paid') return null;
  const fromHandbook = (session.metadata && session.metadata.source === 'handbook') || handbookLinks.includes(session.payment_link);
  if (!fromHandbook) return null;
  const reference = parseReference(session.client_reference_id);
  return {
    session: session.id,
    at: new Date((session.created || event.created) * 1000).toISOString(),
    handbook: reference ? reference.slug : 'ai-engineer',
    part: reference ? reference.part : null,
    topic: reference ? reference.topic : null,
    lang: reference ? reference.lang : null,
    amount: session.amount_total || 0,
    currency: (session.currency || '').toUpperCase(),
    paymentLink: session.payment_link || null,
    livemode: session.livemode ? 1 : 0,
  };
}

// A reader's "Customise" request: { amount: whole HK$, reference (see REFERENCE) }, or null.
export function checkoutRequest(body) {
  if (!body || typeof body !== 'object') return null;
  const { amount, reference } = body;
  if (!validAmount(amount)) return null;
  const parsed = parseReference(reference);
  if (!parsed) return null;
  return { amount, reference, slug: parsed.slug };
}

// The form fields for Stripe's POST /v1/checkout/sessions. Payment Links cannot take an amount
// in their address (and Hong Kong accounts cannot let customers choose a price), so the Worker
// opens a Checkout Session for exactly the amount typed. It mirrors the handbook's Payment Links:
// metadata.source = handbook lets both webhooks tell it apart from course purchases.
export function checkoutSessionFields({ amount, reference, slug }, product) {
  const page = `${SITE}/handbook/${slug}`;
  return {
    mode: 'payment',
    submit_type: 'pay',
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'hkd',
    'line_items[0][price_data][unit_amount]': String(amount * 100),
    'line_items[0][price_data][product]': product,
    success_url: `${page}?thanks=1`,
    // The home page sends a reader who changed their mind back to the post they were reading.
    cancel_url: `${page}?back=1`,
    client_reference_id: reference,
    'metadata[source]': 'handbook',
    'metadata[tier]': 'custom',
    'payment_intent_data[description]': 'AI Engineer Handbook optional support (one-off, own amount)',
    'payment_intent_data[statement_descriptor_suffix]': 'HANDBOOK',
    'payment_intent_data[metadata][source]': 'handbook',
    'custom_text[submit][message]': 'Optional one-off contribution. The handbook is free to read whether or not you pay.',
  };
}

// Stripe's hosted checkout pages are the only place a reader is ever sent to pay.
const isStripeCheckout = (url) => {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' && hostname === 'checkout.stripe.com';
  } catch {
    return false;
  }
};

async function checkout(request, env) {
  if (!env.STRIPE_SECRET_KEY || !env.HANDBOOK_SUPPORT_PRODUCT) {
    return json({ error: 'Checkout is not available right now. The handbook is still free to read.' }, 503);
  }
  if (!(await allowed(env.CHECKOUT_LIMIT, request.headers.get('cf-connecting-ip') || 'unknown'))) {
    return json({ error: 'Too many attempts. Please wait a minute and try again.' }, 429);
  }
  const body = await request.json().catch(() => null);
  const order = checkoutRequest(body);
  if (!order) return json({ error: body && validAmount(body.amount) ? STALE_REFERENCE : AMOUNT_RULE }, 400);

  const failed = () => json({ error: 'Stripe checkout could not be opened. Please try again in a moment.' }, 502);
  let response;
  try {
    response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(checkoutSessionFields(order, env.HANDBOOK_SUPPORT_PRODUCT)).toString(),
    });
  } catch (error) {
    console.error('stripe unreachable', error && error.message);
    return failed();
  }
  const session = await response.json().catch(() => null);
  if (!response.ok || !session || !isStripeCheckout(session.url)) {
    // Stripe's message stays in the logs; the reader only sees that it did not work.
    console.error('stripe checkout failed', response.status, session && session.error && session.error.message);
    return failed();
  }
  return json({ url: session.url });
}

async function stripeWebhook(request, env, now) {
  const body = await request.text();
  if (!(await verifyStripe(body, request.headers.get('stripe-signature'), env.STRIPE_WEBHOOK_SECRET, now))) {
    return json({ error: 'Bad signature' }, 400);
  }
  const links = (env.HANDBOOK_PAYMENT_LINKS || '').split(',').map((id) => id.trim()).filter(Boolean);
  const payment = paymentFrom(JSON.parse(body), links);
  if (payment) {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO payments (session_id, at, handbook, part, topic, lang, amount, currency, payment_link, livemode)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    ).bind(payment.session, payment.at, payment.handbook, payment.part, payment.topic, payment.lang, payment.amount,
      payment.currency, payment.paymentLink, payment.livemode).run();
  }
  return json({ received: true, recorded: Boolean(payment) });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const now = Date.now();
    if (url.pathname === '/api/handbook/checkout' && request.method === 'POST') return checkout(request, env);
    if (url.pathname === '/api/handbook/stripe-webhook' && request.method === 'POST') return stripeWebhook(request, env, now);
    if (url.pathname.startsWith('/api/handbook/')) return json({ error: 'Not found' }, 404);
    const moved = redirectFor(url.pathname);
    if (moved) return new Response(null, { status: 301, headers: { location: moved, 'cache-control': REDIRECT_CACHE } });
    return fetch(request);
  },
};
