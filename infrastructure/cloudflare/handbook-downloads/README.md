# Handbook Worker

This Cloudflare Worker handles the handbook's old PDF addresses and the handbook API on `hillmanchan.com`. (The folder is still called `handbook-downloads`.) It runs only on these two routes:

- `hillmanchan.com/downloads/ai-engineer-handbook/*` (old PDF links, now redirected to posts)
- `hillmanchan.com/api/handbook/*` (the "Customise" checkout and the Stripe webhook; there is no read API or admin page)

The rest of the site does not go through it.

## What it does

### Old PDF links

The handbook is read on the site as posts, so the PDFs are no longer published. Links to them are still shared around, so every address under `/downloads/ai-engineer-handbook/` answers `301` (`cache-control: public, max-age=86400`) with the first post of the same Part:

| Old file | Goes to |
|---|---|
| `AI_Engineer_Handbook_03_Agents.pdf` | `/handbook/ai-engineer/function-calling-and-tool-use` |
| `AI_Engineer_Handbook_03_Agents_EN.pdf` | `/handbook/ai-engineer/function-calling-and-tool-use/en` |
| `AI_Engineer_Handbook_00_Intro.pdf` (part 0) | `/handbook/ai-engineer/preface` |
| any other file | `/handbook/ai-engineer` |

The query string (`?v=...`) is ignored, and `#page=...` never reaches the Worker. The Part-to-post map is `PART_FIRST_POST` in `worker.mjs`, copied from `portfolio/src/data/handbook.json`. A test fails if it stops matching, so after a re-export that changes a Part's first post, update the map.

Downloads are no longer counted and there is no download rate limit. The `downloads` table and its rows stay in D1 for the old numbers.

### Payments

#### Customise checkout

`POST /api/handbook/checkout` with `{"amount": 35, "reference": "ai-engineer__t03-1__en"}` opens a Stripe Checkout Session for exactly that many Hong Kong dollars and returns `{"url": "https://checkout.stripe.com/..."}`. The support box at the end of each post (and at the bottom of the handbook home) sends the reader there.

A Payment Link cannot do this. Its address cannot carry an amount, and Hong Kong accounts cannot let customers choose a price, so the old "Customise" link sold HK$1 units with the quantity set to 50. Readers saw HK$50 and nothing more.

- The amount must be a whole number from HK$5 to HK$5,000, and the reference must be one of the forms below, or the Worker answers `400`.
- Each visitor gets 10 checkouts a minute (`CHECKOUT_LIMIT`), then `429`.
- The session is sold under the product `HANDBOOK_SUPPORT_PRODUCT` and tagged `metadata.source = handbook`, so the webhook below records it. The system-design webhook (`sa-webhook`) skips sessions with that tag.
- Stripe sends the reader back to `/handbook/<slug>?thanks=1`, the same as the Payment Links. The site remembers which post the reader came from and offers a link back to it.
- The checkout page says the contribution is optional and the handbook is free to read whether or not they pay.
- With no `STRIPE_SECRET_KEY` the Worker answers `503`, and the support box says so. A Stripe error is a `502`, and its details stay in the Worker logs.

`STRIPE_SECRET_KEY` should be a restricted key on the Hillman Projects account with only **Checkout Sessions: Write**.

#### Webhook

`POST /api/handbook/stripe-webhook` receives Stripe `checkout.session.completed` events. The Stripe webhook endpoint is `we_1UfQxl9Pqr2DwjwZJhzF1Uf0` on the Hillman Projects account.

The Worker checks the Stripe signature. It records a payment only if it is paid and came from the handbook: a Payment Link or a Customise checkout. A session counts as a handbook payment if it has `metadata.source = handbook`, or if its link is listed in `HANDBOOK_PAYMENT_LINKS`.

The site adds a `client_reference_id` to every checkout, so each payment records which post and language it came with:

| Reference | Meaning | `part` | `topic` |
|---|---|---|---|
| `ai-engineer__t03-1__en` | post 3.1, English | 3 | `3.1` |
| `ai-engineer__t00-0__zh` | the preface | 0 | `0` |
| `ai-engineer__home__zh` | the handbook home | NULL | `home` |
| `ai-engineer__p02__en` | old per-Part form (Payment Links and checkouts opened before posts) | 2 | NULL |

A reference the Worker does not recognise is still recorded, with `part`, `topic` and `lang` left NULL.

## Checking the numbers

The data is only in D1. Query it with Wrangler from this folder:

```bash
# Payments per post (topic) and language, amounts in HK$
npx wrangler d1 execute hillmanchan-handbook --remote --command \
  "SELECT topic, lang, COUNT(*), SUM(amount)/100.0 FROM payments GROUP BY 1,2"

# Downloads (counted until the handbook moved to posts) and distinct people per part and language
npx wrangler d1 execute hillmanchan-handbook --remote --command \
  "SELECT handbook, part, lang, COUNT(*) AS downloads, COUNT(DISTINCT visitor) AS people FROM downloads GROUP BY 1,2,3 ORDER BY 1,2,3"

# Downloads per day
npx wrangler d1 execute hillmanchan-handbook --remote --command \
  "SELECT day, COUNT(*) AS downloads, COUNT(DISTINCT visitor) AS people FROM downloads GROUP BY day ORDER BY day DESC LIMIT 30"

# Payments (amount in cents) per part
npx wrangler d1 execute hillmanchan-handbook --remote --command \
  "SELECT handbook, part, lang, currency, COUNT(*) AS payments, SUM(amount)/100.0 AS total FROM payments GROUP BY 1,2,3,4"
```

## Rate limiting

Only "Customise" checkouts are rate limited (`CHECKOUT_LIMIT`, 10 a minute per visitor). The limit is approximate: Cloudflare counts per location and is eventually consistent. If the limiter is missing or fails, the request goes through.

## Commands

Run these from this folder, logged in to Wrangler.

```bash
node --test worker.test.mjs                                    # tests
npx wrangler deploy                                            # deploy
npx wrangler d1 execute hillmanchan-handbook --remote --file schema.sql   # schema for a new database (idempotent)
npx wrangler tail                                              # live logs
```

The secrets are `STRIPE_WEBHOOK_SECRET` and `STRIPE_SECRET_KEY` (set each with `npx wrangler secret put <NAME>`). `IP_SALT` was only used to hash download visitors and is no longer read.

### Migrations

`schema.sql` already has every column, so a new database needs only that. An existing database needs each file in `migrations/` run once, in order, with `d1 execute` (not `d1 migrations apply`: these files were never tracked by Wrangler's migrations table, and re-running one fails with "duplicate column"):

```bash
# 0002: payments.topic (the post a payment came from)
npx wrangler d1 execute hillmanchan-handbook --remote --file migrations/0002_payments_topic.sql
# --remote can silently do nothing, so check the column is really there:
npx wrangler d1 execute hillmanchan-handbook --remote --command "PRAGMA table_info(payments)"
```

Order for the per-post release: run migration 0002, then deploy the Worker, then deploy the site. A Worker that writes `topic` before the column exists fails every webhook insert (Stripe retries them), and a site that sends post references before the Worker accepts them gets `400` from Customise checkout.

To add another handbook:

1. Add it to `HANDBOOKS` in `worker.mjs` (old PDF folder, if it had one, mapped to its site slug). References are accepted only for slugs listed there.
2. If it had PDFs, add a route for its folder in `wrangler.jsonc` and a Part-to-post map like `PART_FIRST_POST` (the redirect currently uses the one map for every handbook).
3. Add its Payment Link ids to `HANDBOOK_PAYMENT_LINKS`.
