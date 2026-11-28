# Handbook downloads Worker

This Cloudflare Worker sits in front of the handbook PDFs and the handbook API on `hillmanchan.com`. It runs only on these two routes:

- `hillmanchan.com/downloads/ai-engineer-handbook/*`
- `hillmanchan.com/api/handbook/*` (the "Customise" checkout and the Stripe webhook; there is no read API or admin page)

The rest of the site does not go through it.

## What it does

### Downloads

Each visitor (IP address) is rate limited:

- 10 whole-file downloads a minute.
- 120 requests a minute, counting the byte ranges a PDF viewer asks for.

Over either limit, the visitor gets `429`. Within the limits, the file is served from the Cloudflare cache, which falls back to CloudFront and then S3.

Every successful whole-file download is stored in D1. A row holds the time, the part, the language, a country code, and a salted SHA-256 hash of the IP address. The IP address itself is never stored. If the same visitor fetches the same file again within 30 minutes, it counts as one download.

### Payments

#### Customise checkout

`POST /api/handbook/checkout` with `{"amount": 35, "reference": "ai-engineer__p02__en"}` opens a Stripe Checkout Session for exactly that many Hong Kong dollars and returns `{"url": "https://checkout.stripe.com/..."}`. The download pop-up sends the reader there.

A Payment Link cannot do this. Its address cannot carry an amount, and Hong Kong accounts cannot let customers choose a price, so the old "Customise" link sold HK$1 units with the quantity set to 50. Readers saw HK$50 and nothing more.

- The amount must be a whole number from HK$5 to HK$5,000, or the Worker answers `400`.
- Each visitor gets 10 checkouts a minute (`CHECKOUT_LIMIT`), then `429`.
- The session is sold under the product `HANDBOOK_SUPPORT_PRODUCT` and tagged `metadata.source = handbook`, so the webhook below records it. The system-design webhook (`sa-webhook`) skips sessions with that tag.
- Stripe sends the reader back to `/handbook/<slug>?thanks=1`, the same as the Payment Links.
- With no `STRIPE_SECRET_KEY` the Worker answers `503`, and the pop-up says so. A Stripe error is a `502`, and its details stay in the Worker logs.

`STRIPE_SECRET_KEY` should be a restricted key on the Hillman Projects account with only **Checkout Sessions: Write**.

#### Webhook

`POST /api/handbook/stripe-webhook` receives Stripe `checkout.session.completed` events. The Stripe webhook endpoint is `we_1UfQxl9Pqr2DwjwZJhzF1Uf0` on the Hillman Projects account.

The Worker checks the Stripe signature. It records a payment only if it is paid and came from the handbook: a Payment Link or a Customise checkout. A session counts as a handbook payment if it has `metadata.source = handbook`, or if its link is listed in `HANDBOOK_PAYMENT_LINKS`.

The site adds `client_reference_id=<slug>__pNN__<zh|en>` to every checkout, so each payment records which part and language it came with.

## Checking the numbers

The data is only in D1. Query it with Wrangler from this folder:

```bash
# Downloads and distinct people per part and language
npx wrangler d1 execute hillmanchan-handbook --remote --command \
  "SELECT handbook, part, lang, COUNT(*) AS downloads, COUNT(DISTINCT visitor) AS people FROM downloads GROUP BY 1,2,3 ORDER BY 1,2,3"

# Downloads per day
npx wrangler d1 execute hillmanchan-handbook --remote --command \
  "SELECT day, COUNT(*) AS downloads, COUNT(DISTINCT visitor) AS people FROM downloads GROUP BY day ORDER BY day DESC LIMIT 30"

# Payments (amount in cents) per part
npx wrangler d1 execute hillmanchan-handbook --remote --command \
  "SELECT handbook, part, lang, currency, COUNT(*) AS payments, SUM(amount)/100.0 AS total FROM payments GROUP BY 1,2,3,4"
```

## Rate limiting and cost

The PDFs are cached by Cloudflare, so most downloads never reach CloudFront and cost nothing.

The rate limits are approximate. Cloudflare counts per location and is eventually consistent. In a test, one client was blocked after about 95 requests in quick succession. That is enough to stop one machine downloading in a loop, but it is not an exact quota.

## Commands

Run these from this folder, logged in to Wrangler.

```bash
node --test worker.test.mjs                                    # tests
npx wrangler deploy                                            # deploy
npx wrangler d1 execute hillmanchan-handbook --remote --file schema.sql   # schema (idempotent)
npx wrangler tail                                              # live logs
```

The secrets are `IP_SALT`, `STRIPE_WEBHOOK_SECRET` and `STRIPE_SECRET_KEY` (set each with `npx wrangler secret put <NAME>`).

To add another handbook:

1. Add its download folder to `HANDBOOKS` in `worker.mjs`.
2. Add a route for it in `wrangler.jsonc`.
3. Add its Payment Link ids to `HANDBOOK_PAYMENT_LINKS`.
