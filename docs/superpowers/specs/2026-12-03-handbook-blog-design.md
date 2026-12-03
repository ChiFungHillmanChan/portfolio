# AI Engineer Handbook as blog posts — design

Date: 2026-12-03 · Status: draft for review (Hillman's answers folded in: preface 1A, payments 2A)

## Intent

The AI 軟件工程師完整學習手冊 is published today as 20 PDF booklets (Parts 00–10, Traditional
Chinese and English) behind a "choose an amount, then download" pop-up at
`hillmanchan.com/handbook/ai-engineer`. Readers have told Hillman that a site asking them to
download PDFs looks like a scam or malware lure, and they hesitate. Hillman wants the handbook
read **on the page** instead, as blog posts: no file ever downloads, each post can be updated in
place, and each post has its own link to share. The optional, one-off support payment stays.

## Goals

- Every topic of the handbook is a web page on hillmanchan.com, in the existing portfolio look
  (same `Layout`, Tailwind classes, light and dark mode).
- **One post per topic: 80 posts** (Hillman chose this over one long post per Part), each in
  Traditional Chinese and English.
- A shared link shows the post's own title and description in WhatsApp, Threads, LinkedIn, X and
  Google, which do not run the site's JavaScript.
- Updating a post stays the same workflow as today: edit `content_v2/*.md` / `content_en/*.md`
  in `~/Desktop/ai-engineer-handbook` → run the export script → PR on the portfolio repo.
- Support payments keep working: HK$10 / HK$20 Payment Links and the typed "Customise" amount
  through the handbook Worker.

## Non-goals

- Comments, likes, view counters, newsletter sign-up.
- An editor or CMS. The Markdown files in the handbook repo stay the only source.
- Any PDF or "download for offline" option (see Anti-goals).
- Content changes. The text, diagrams and code are published as they are, with one exception:
  the preface's booklet/PDF passages get a web version (see Preface).

## Anti-goals (would make this a failure even if it works)

- **Anything that still downloads a file**, or links to one, from the handbook pages. That is the
  exact thing readers distrust.
- **Gating or nagging.** No pop-up before or while reading, no "support to continue", no blurred
  text. The support box sits at the end of the post and is ignorable.
- **Link previews showing the portfolio home page** instead of the post.
- **A slow post.** No 1 MB+ diagram library loaded in the reader's browser.

## Constraints (from the code as it is)

- Site: Create React App (`react-scripts build`), React Router, deployed by
  `.github/workflows/deploy.yml` to S3 + CloudFront `E2SYHEFLV89R32`. Unknown paths 404 in S3 and
  CloudFront answers with `/index.html` (status 200), which is how deep links work today.
  A viewer-request CloudFront Function `portfolio-subdomain-rewrite` already exists.
- `Seo.js` sets title/meta tags in the browser only, so crawlers see the home page's tags.
- Handbook source: `~/Desktop/ai-engineer-handbook` (git, no remote). `build.py` already turns the
  Markdown into HTML: `render()` handles `@intro`, `### ` sections, pygments-highlighted code and
  ```` ```mermaid ```` blocks with a `%% caption:` line, then Chrome (Playwright) runs
  `vendor/mermaid.min.js` and prints PDFs. `export_site.py` copies released PDFs into the portfolio
  and writes `portfolio/src/data/handbook.js`.
- The `content_en` edition mirrors `content_v2` topic for topic (80 `## ` topics in 10 files).
  Some Chinese titles are Chinese text ("Python 基礎速覽"); every English title is ASCII.
- Payments: `portfolio/src/data/supportLinks.js` (Payment Links + `handbookCustom`),
  `portfolio/src/handbookSupport.js` (localStorage helpers), Worker
  `infrastructure/cloudflare/handbook-downloads` on routes `/downloads/ai-engineer-handbook/*`
  and `/api/handbook/*`. The Worker's Customise checkout returns readers to
  `/handbook/<slug>?thanks=1`; the Payment Links have that same fixed return URL set in Stripe.
  Every checkout must keep `metadata.source = handbook` / the listed Payment Links so `sa-webhook`
  skips it.
- CSP (security-headers Worker) allows `style-src 'unsafe-inline'`, so inline SVG styles from
  mermaid are fine.
- The portfolio repo is public. Nothing in the posts may name clients/employers (7.7 load-test case
  study is already written anonymously; keep it that way).

## Approaches considered

1. **Render HTML at export time (chosen).** `export_site.py` reuses `build.py`'s `render()`,
   uses the same Chrome/Playwright step to turn every mermaid block into inline SVG, and writes one
   HTML fragment per topic per language into the portfolio. React only places the fragment in the
   page. Fast posts, diagrams identical to the PDFs, same update workflow. Cost: Python changes.
2. Copy the Markdown into the site and render it in the browser with `react-markdown` + mermaid.
   Little Python work, but every reader downloads mermaid (1 MB+), the `@intro` / caption syntax
   must be re-implemented in JavaScript, and the web and print versions drift apart.
3. A separate static blog (e.g. Astro on a subdomain). Built-in SEO, but a second design system and
   deploy pipeline, against "use the current portfolio format".

Hillman picked **1**.

## Design

### Addresses

| Page | URL |
|---|---|
| Handbook home (contents) | `/handbook/ai-engineer` (exists; becomes the contents page) |
| Post, Chinese | `/handbook/ai-engineer/<topic-slug>` |
| Post, English | `/handbook/ai-engineer/<topic-slug>/en` |
| Preface (today's Part 00 booklet) | `/handbook/ai-engineer/preface` (+ `/en`) |

- `<topic-slug>` comes from the **English** topic title: lower-case, ASCII, words joined with `-`
  (`function-calling-and-tool-use`, `model-context-protocol-mcp`). The export script fails if two
  slugs collide. A small `slugs.json` override map in the handbook repo lets a slug stay fixed if a
  title is later reworded, so shared links never break.
- The language is part of the path (not `?lang=`) so each language has its own static page and
  its own link preview. The language toggle on a post links between the two.

### What the export script writes (portfolio repo)

`export_site.py` gains a web export (and drops the PDF copy):

- `portfolio/public/handbook-content/ai-engineer/<slug>.<zh|en>.html` — the article body only:
  sections, code, inline SVG diagrams with captions, tables. Section headings get stable ids
  (`id="concept"`, … derived from the English `### ` heading) for in-page links and the on-page
  contents list. Mermaid is fully pre-rendered; no `<script>` in the output (the script asserts it).
- `portfolio/src/data/handbook.js` — same role as today, minus `file`/`version`/`pages`/
  `topicPages`, plus per topic: `slug`, `number` (e.g. `3.1`), `title`, `summary` (first sentence
  of 概念 / Concept, ≤ 160 chars, used for meta description and cards), `sections` (id + heading),
  `readingMinutes`, `hash` (content hash, used to cache-bust the fragment URL) for both languages.
- Pygments CSS for code blocks, scoped under `.handbook-article`, with a dark-mode variant.
- Topic numbering (`3.1`) and cross-references in the text ("見 2.4 Embeddings…") stay as plain
  text in v1; turning them into links is left to the builder if it is straightforward.

### Post page (new `HandbookPostPage`)

```
← AI Engineer Handbook · Part 03 Agents & Orchestration
3.1
Function Calling and Tool Use
8 min read · 繁體中文 | English · Last checked 28 November 2026

[ Book contents ]  left column on desktop: all 80 topics grouped by Part, current one highlighted
[ On this page: 概念 · 新手入門 · 圖解 · 核心重點 · 業界實況 · 常見錯誤 · 例子 · 逐步解說 · 面試問答 · 動手練習 ]
                   right column on desktop, highlights the section being read
                   (both collapse into tappable bars under the title on a phone)
<article body: the exported fragment>

[ Author box: photo, name, one-line bio, link to hillmanchan.com ]

┌ Found this useful? ────────────────────────────────────────┐
│ This handbook is free. Supporting it is optional and        │
│ one-off.   [HK$10] [HK$20] [Customise]   → Stripe checkout  │
└────────────────────────────────────────────────────────────┘
‹ 2.11 Reasoning Models…            3.2 Structured Outputs… ›
[ Share: copy link ]
```

- Fetches its fragment from `/handbook-content/ai-engineer/<slug>.<lang>.html?v=<hash>` and injects
  it (trusted, generated content; no user input reaches it). While loading it shows a skeleton;
  on failure a retry message.
- Prev/next run through all 80 topics in book order across Parts.
- Light/dark: article typography via Tailwind classes on `.handbook-article`. Mermaid SVGs are
  drawn in the light theme, so in dark mode each diagram sits on a white rounded card.
- Wide tables and code scroll horizontally inside their own box; the page never scrolls sideways
  on a phone.
- The "Copy link" button uses `navigator.share` on phones where available, otherwise copies the URL.
  Icons are SVG, never emoji (site rule).
- Every `### ` section heading is a shareable anchor (`#interview-qa` etc.).
- Under the title: reading time (computed at export from character/word count), the last-checked
  date, and the language toggle.
- Author box at the end of every post, before prev/next: photo, name, one line, portfolio link.
- Reference for the look and the reasoning behind each element: the "Handbook 網上文章參考" artifact
  (https://claude.ai/artifact/6HdjyddsywCu2aci1m3Sp1), which Hillman approved. Its option A
  (end-of-post card) is the chosen support placement; floating buttons and banners are out.

### Handbook home (`/handbook/ai-engineer`, reworked `HandbookPage`)

- Keeps the header, stats and the Part-by-Part contents list.
- Each topic row links to its post (instead of a PDF page). Each Part card has "Start reading" →
  its first topic. A "Read the preface" link replaces Part 00's download.
- The language toggle stays; it now decides which language the topic links open.
- All "Download PDF" buttons, the `DownloadDialog`, page counts and "each part is a separate PDF"
  copy are removed. The availability line becomes a plain count ("80 topics in 10 parts").
- One support box at the bottom, same component as the posts.
- `/handbook` index card text no longer says PDF. Every other "download" wording goes too: the
  `Seo.js` descriptions, the `handbooks.js` summary, and the Worker's Stripe checkout text
  ("free to download"). *(Builder-check fix.)*

### Support payments

- New `SupportBox` component reuses the current amount buttons and the Customise input/Worker call
  from `DownloadDialog`, without the HK$0 option (reading is already free, so there is nothing to
  pick "free" for).
- **Payments are recorded per post (Hillman chose this).** The `client_reference_id` changes from
  `ai-engineer__p<NN>__<zh|en>` to `ai-engineer__t<NN>-<K>__<zh|en>` (e.g.
  `ai-engineer__t03-1__en`; the preface uses `t00-0`, the home page `ai-engineer__home__<zh|en>`).
  - Worker: `REFERENCE` accepts the new forms (and still the old `__pNN__` form, for checkouts
    opened before the switch). `checkoutRequest()` and `paymentFrom()` parse them.
  - D1: migration adds `payments.topic TEXT` (e.g. `3.1`, `home`); `payments.part` stays INTEGER
    and is still filled with the Part number (NULL for `home`), so Hillman's existing queries
    keep working. Apply with `wrangler d1 execute --remote` and verify with `PRAGMA table_info`
    (remote execute can silently no-op).
  - The README's "Checking the numbers" queries gain a per-topic version.
  - **Order:** migration → Worker deploy → site deploy, so a Customise checkout from a new post is
    never answered with 400.
- Before leaving for Stripe the page remembers the post path in localStorage (replacing
  `rememberPendingDownload`). Stripe returns to `/handbook/ai-engineer?thanks=1` as today (the
  Payment Link redirect cannot vary per post); the page shows a thank-you dialog with
  "Back to <post title>" and returns the reader there. Nothing is downloaded.
- `markSupported` is kept only to change the box's wording to a thank-you on later visits.
- The Worker's Customise endpoint keeps its return URL; no Stripe dashboard change is needed.

### Link previews and search (static pages)

- New `portfolio/scripts/prerender-handbook.mjs` runs after `react-scripts build` (a `postbuild`
  script). For each post and language, and for the handbook home, it copies `build/index.html`
  and writes into `<head>`: `<title>`, meta description, canonical URL, `og:*` / `twitter:*`
  tags, `hreflang` alternates (zh-HK ↔ en) and JSON-LD `Article`; and into the root element the
  article body, so crawlers see real text. React then renders over it as normal (`createRoot`, not
  hydrate).
- S3 must serve them at the extensionless paths `handbook/ai-engineer`, `…/<slug>` and
  `…/<slug>/en` with no CloudFront Function change. A filesystem cannot hold a file and a folder
  at the same path (`<slug>` vs `<slug>/en`), so the script writes to a staging folder
  (`build/_prerender/…/index.html`) plus a manifest of S3 key → file, and `deploy.yml` uploads
  each with `aws s3 cp --content-type text/html --cache-control "no-cache, no-store,
  must-revalidate"`. The general `s3 sync` excludes `_prerender/*`. *(Builder-check fix.)*
- `Seo.js` gains handbook post titles/descriptions so in-app navigation updates the tab title too.
- `scripts/generate-portfolio-sitemap.mjs` adds all 162 post URLs (80 × 2 + preface × 2).
- Preview image: the existing `port_logo.png` in v1. A per-post generated card image is left as a
  later improvement.

### Preface (Hillman chose 1A)

- The preface lives in `build.py` as HTML strings (`PREFACE`, `ABOUT`, `HOWTO` + `_EN`) and the
  booklet list comes from `booklet_list()`. These become the `preface` post.
- 序 / Preface and 關於作者 / About the Author are published as written.
- 如何使用 / How to Use: the paragraph about booklets ("open only the booklet you are studying…",
  "coming soon on the website") gets a web-only version in both languages. The builder drafts it;
  **Hillman approves the wording before release.** The PDF strings are not changed.
- 分冊目錄 / The Booklets (the list of PDF files) is left out of the web version: the handbook
  home already lists every topic.
- PDF-only styling in these strings (colour legend swatches `lg-grid`/`sw`, `pill` legend table)
  is ported to plain HTML/Tailwind in the fragment, or dropped where it only explains print.

### Retiring the PDFs

- Delete `portfolio/public/downloads/ai-engineer-handbook/` from the repo, and the PDFs from S3
  (`aws s3 rm --recursive`; the deploy sync never deletes).
- The handbook Worker's `/downloads/ai-engineer-handbook/*` route answers **301** to the matching
  Part's first post (`…_03_Agents.pdf` → `/handbook/ai-engineer/function-calling-and-tool-use`,
  `_EN.pdf` → its `/en` page, the Intro → `/preface`), so old shared links still land somewhere
  useful. Download counting in D1 stops; the table and old rows stay.
- `build.py` keeps producing PDFs for Hillman's own use; they are just never published.

### Tests

- Export script: 80 topics × 2 languages exported, unique slugs, no `<script>` or mermaid source
  left in any fragment, every fragment has ≥ 1 section id, summaries ≤ 160 chars.
- `HandbookPostPage`: renders title/sections, prev/next order across Part boundaries, language
  toggle path, fetch failure state.
- `SupportBox`: amounts, Customise validation (HK$5–5,000), remembered return path → thank-you
  dialog → back link.
- Prerender script: a generated page has the post's `og:title`, canonical and body text.
- `HandbookPage.test.js` rewritten: no "Download PDF" anywhere, topics link to posts.
- Worker: PDF path → 301 to the right post; new reference forms accepted by checkout and
  recorded by the webhook with `topic` + `part`; old `__pNN__` form still accepted.
- Manual: a shared link pasted in WhatsApp shows the post title (after deploy).

## Later (not in v1)

- A generated preview image per post (v1 uses `port_logo.png`).
- A one-line change log at the end of each post ("Updated December 2026: …").
- A "how to cite this post" block.

## Left to the builder

- Exact Tailwind typography for the article, within the existing portfolio look.
- Whether cross-references become links in v1.
- How the export step drives Chrome (reuse `build.py`'s Playwright session or a separate pass).
- Order of release steps, as long as there is no window where the handbook page offers downloads
  that 404 (ship site + Worker redirect together, then remove S3 PDFs).
