# AI Engineer Handbook as Blog Posts — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the handbook's PDF downloads with 80 on-site posts (+ preface) in Traditional Chinese and English, each with its own shareable link and link preview, keeping the optional Stripe support.

**Architecture:** The handbook repo renders every topic to an HTML fragment at export time (reusing `build.py`'s Markdown renderer, with mermaid pre-rendered to inline SVG by Playwright) and writes a new `handbook.js` index into the portfolio. The portfolio adds a post page that fetches and shows a fragment, reworks the handbook home into a contents page, moves support into an end-of-post box, and a postbuild script writes one static HTML page per post with its own meta tags. The handbook Worker records payments per post and 301-redirects old PDF links.

**Tech Stack:** Python 3.14 + markdown + pygments + Playwright (handbook repo, `.venv`), React 18 / CRA / React Router / Tailwind / Jest (portfolio), Node 22 `node --test` (scripts, Worker), Cloudflare Worker + D1, S3 + CloudFront.

**Spec:** `docs/superpowers/specs/2026-12-03-handbook-blog-design.md` (read it with this plan). Visual reference: https://claude.ai/artifact/6HdjyddsywCu2aci1m3Sp1

## Repos and branches

- **Handbook repo** `~/Desktop/ai-engineer-handbook` (git, **no remote** — commit locally only). Create `feat/web-export` from `expanded-edition`. Never stage `__pycache__/build.cpython-314.pyc`. Tests: `.venv/bin/python -m unittest` (no pytest installed).
- **Portfolio repo** worktree `~/Desktop/HillmanChan_portfolio/.claude/worktrees/handbook-blog`, branch `feat/handbook-blog` (design doc already committed). Run `npm ci` in `portfolio/` first (worktree has no `node_modules`). Jest: `cd portfolio && CI=true npx react-scripts test --watchAll=false <pattern>`. Node tests: `node --test <file>`.

## Global Constraints

- No emoji anywhere in UI or copy; icons are inline SVG.
- No handbook page may download or link to a file (`.pdf`, `download` attribute). The words "download" / "PDF" do not appear in handbook UI copy, `Seo.js` handbook entries, `handbooks.js`, or the Worker's checkout text.
- No gating or pop-ups before/while reading; the only support UI is the end-of-post `SupportBox` (and the same box at the bottom of the handbook home).
- Support amounts: Payment Links HK$10 and HK$20 (`supportLinks.handbookTiers`, unchanged); Customise HK$5–5,000 whole dollars via `POST /api/handbook/checkout`. No HK$0 option.
- Every handbook checkout keeps `metadata.source = handbook` (Customise) or is one of `HANDBOOK_PAYMENT_LINKS` (Payment Links), so `sa-webhook` skips it.
- Payment reference forms: `ai-engineer__t<NN>-<K>__<zh|en>` (post; preface = `t00-0`), `ai-engineer__home__<zh|en>` (home). Old `ai-engineer__p<NN>__<zh|en>` stays accepted by the Worker.
- URLs: home `/handbook/ai-engineer`; post zh `/handbook/ai-engineer/<slug>`; post en `/handbook/ai-engineer/<slug>/en`; preface slug `preface`.
- Slugs come from the English topic title: lower-case ASCII, runs of non-alphanumerics → single `-`, trimmed. `slugs.json` (handbook repo) overrides by topic number (`"7.1": "..."`). Collision = export fails.
- Inputs that take text are ≥16px (iOS zoom).
- Repo is public: no client or employer names in posts, tests or fixtures.
- Deploy via PR from `feat/handbook-blog`; never push `main`; **do not merge** until Hillman says so. `git status` before every commit (parallel sessions share trees).
- After any `sw.js` change: bump `CACHE` and run `node --test portfolio/public/games/pwa.test.mjs` (not in CI).
- D1 remote changes: `npx wrangler d1 execute hillmanchan-handbook --remote ...`, then verify with `PRAGMA table_info(payments)` (remote execute can silently no-op).
- The web "How to Use" booklet paragraph (Task 2) needs Hillman's approval of the wording before release.

## Review Focus

1. **Fragment URL answered by the SPA fallback.** A missing fragment 404s in S3 and CloudFront returns `/index.html` with 200, so a naive fetch would inject the whole site into the article. Expected: the post shows its error state. → Task 7 test `a fragment request answered with the site's index.html is treated as an error`.
2. **Diagram labels clipped on readers' devices.** Mermaid measures text with the build machine's fonts; a reader without them gets cut-off labels. Expected: diagrams render with `"Noto Sans HK"` at export and the post page loads that same Google font. → Task 2 test `every svg declares the Noto Sans HK font`, Task 7 test `the post page loads the Noto Sans HK stylesheet once`.
3. **Old shared PDF links with `?v=` and `#page=`.** Expected: 301 to the matching Part's first post (EN file → `/en`), query ignored. → Task 10 test `old PDF links with a version query redirect to the right post`.
4. **Odd post addresses**: trailing slash, unknown slug, upper-case slug, `/en` on an unknown slug. Expected: trailing slash and case resolve to the post; unknown → redirect to `/handbook/ai-engineer`. → Task 7 test `unknown or oddly written post addresses`.
5. **Return from Stripe with storage blocked or a stale/foreign return path.** Expected: thank-you dialog still shows; the back link appears only for a valid `/handbook/ai-engineer/...` path. → Task 5 test `takeReturnPath ignores paths outside the handbook and expired entries`, Task 8 test `thanks dialog without a remembered post`.

---

## Handbook repo

### Task 1: Topic records for the web (`web_export.py`, pure part)

**Files:**
- Create: `~/Desktop/ai-engineer-handbook/web_export.py`
- Create: `~/Desktop/ai-engineer-handbook/slugs.json` (`{}`)
- Test: `~/Desktop/ai-engineer-handbook/test_web_export.py`

**Interfaces:**
- Produces (pure functions, no `build` import at module level):
  - `slugify(title: str) -> str`
  - `assign_slugs(en_parts: list[tuple[int, list[str]]], overrides: dict[str, str]) -> dict[str, str]` — key `"<part>.<k>"` → slug; raises `ValueError` naming both topics on collision.
  - `section_ids(en_headings: list[str]) -> list[str]` — slugify each heading, de-duplicated with `-2`, `-3`.
  - `add_section_ids(fragment_html: str, ids: list[str]) -> str` — sets `id` on the n-th `<h3 class="sub …">`; raises `ValueError` if counts differ.
  - `reading_minutes(text: str) -> int` — CJK chars / 400 + Latin words / 220, rounded up, min 1.
  - `summary(concept_text: str, limit: int = 160) -> str` — first sentence (ends at `。`, `. ` or `！？`), cut to `limit` with `…`.
  - `split_topics(md_text: str) -> list[tuple[str, str]]` — `(title, body)` per `## ` outside code fences (same rule as `build.load_sections`).
  - `h3_headings(body: str) -> list[str]` — `### ` headings outside code fences.

- [ ] **Step 1: Create branch** — `cd ~/Desktop/ai-engineer-handbook && git switch -c feat/web-export expanded-edition`
- [ ] **Step 2: Write failing tests** in `test_web_export.py` (`unittest.TestCase`):
  - `slugify("Model Context Protocol (MCP)") == "model-context-protocol-mcp"`; `slugify("Data Structures & Algorithms") == "data-structures-algorithms"`; `slugify("scikit-learn: Pipelines and Model Training") == "scikit-learn-pipelines-and-model-training"`.
  - `assign_slugs([(3, ["Function Calling and Tool Use"])], {})["3.1"] == "function-calling-and-tool-use"`; override `{"7.1": "project-target"}` wins; two titles slugifying alike → `ValueError` whose message contains both numbers.
  - `section_ids(["Concept", "Interview Questions", "Concept"]) == ["concept", "interview-questions", "concept-2"]`.
  - `add_section_ids('<h3 class="sub concept"><span>概念</span></h3><p>x</p>', ["concept"])` contains `<h3 id="concept" class="sub concept">`; count mismatch → `ValueError`.
  - `reading_minutes("字" * 800) == 2`; `reading_minutes("word " * 10) == 1`.
  - `summary("Function calling 是機制。第二句。") == "Function calling 是機制。"`; a 300-char sentence → length ≤ 160 and ends with `…`.
  - `split_topics` ignores `## ` inside a ```` ``` ```` block.
  - **Real-content test** `test_both_editions_line_up`: for every `content_v2/NN_*.md` and its `content_en` twin, topic counts are equal and, per topic, `len(h3_headings(zh)) == len(h3_headings(en))`; and `assign_slugs` over all 80 EN titles + `slugs.json` raises nothing and yields 80 unique slugs.
- [ ] **Step 3: Run** `.venv/bin/python -m unittest test_web_export -v` → FAIL (module missing).
- [ ] **Step 4: Implement** the functions above in `web_export.py`. If `test_both_editions_line_up` fails on real content, add the needed entry to `slugs.json` or report the mismatched topic — do not change content.
- [ ] **Step 5: Run** the tests → PASS.
- [ ] **Step 6: Commit** `git add web_export.py slugs.json test_web_export.py && git commit -m "Add topic records for the web export"`

### Task 2: Render fragments with pre-drawn diagrams + preface

**Files:**
- Modify: `~/Desktop/ai-engineer-handbook/web_export.py` (add CLI + rendering)
- Test: `~/Desktop/ai-engineer-handbook/test_web_export.py` (add)

**Interfaces:**
- Consumes: Task 1 functions; `build.render`, `build.MERMAID_INIT`, `build.PREFACE/ABOUT/HOWTO` (+`_EN` — check how `build.py` selects them under `--en`), `build.FILES`.
- Produces: CLI `.venv/bin/python web_export.py --v2|--en` (the flag is read by `build` at import, so `import build` happens inside `main()` after argv is as given). Writes `build/<v2|en>/web/<slug>.html` per topic, `build/<v2|en>/web/preface.html`, and `build/<v2|en>/web/manifest.json`:
  ```json
  {"lang": "zh|en", "preface": {"title": "...", "sections": [{"id": "...", "heading": "..."}], "readingMinutes": 3, "summary": "...", "hash": "<10 hex>"},
   "parts": [{"number": 3, "title": "...", "intro": "...", "topics": [{"number": "3.1", "slug": "...", "title": "...", "sections": [...], "readingMinutes": 8, "summary": "...", "hash": "..."}]}],
   "stats": {"diagrams": 130, "questions": 151}}
  ```
  `hash` = first 10 hex of SHA-256 of the fragment file. Section ids always come from the **English** headings (zh run reads `content_en` for ids).
- [ ] **Step 1: Write failing tests** (they run the CLI once in `setUpClass` for `--en` into a temp copy of the output, or against `build/en/web` after running it):
  - `test_fragments_have_no_script_or_mermaid_source`: no fragment contains `<script`, `pre class="mermaid"`, `mermaid-error`.
  - `test_every_svg_declares_the_noto_sans_hk_font`: every `<svg` in every fragment has `Noto Sans HK` in its font-family/style.
  - `test_every_fragment_has_section_ids`: each topic fragment has ≥1 `<h3 id=`, and the ids equal the manifest `sections` ids.
  - `test_manifest_has_80_topics_with_unique_slugs` and summaries ≤160 chars.
  - `test_preface_has_no_booklet_list_or_pdf_names`: `preface.html` contains no `.pdf`, no `toc-file`, no `分冊目錄`/`The Booklets`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement rendering.** Per topic: `build.render(body)` → `add_section_ids`. Render diagrams with Playwright (`chromium.launch(channel="chrome")`, as `build.py` does): one page per Part, all its topic fragments in `<article data-slug=…>` wrappers, `MERMAID_INIT` with `fontFamily` overridden to `'"Noto Sans HK", sans-serif'` and a `<link>` to `https://fonts.googleapis.com/css2?family=Noto+Sans+HK:wght@400;500;700&display=swap`; await `window.mermaidDone`, fail on any error; read back each wrapper's `innerHTML`. Strip any `<script>`. Mermaid SVG ids must be unique per fragment (they are: one render page per Part).
- [ ] **Step 4: Preface.** `preface.html` = `PREFACE + ABOUT + web_howto(lang)`; no `booklet_list()`. `web_howto` is `HOWTO` with its `<h3 class="plain">分冊</h3><p>…</p>` (EN: the booklets heading/paragraph) replaced by this draft, which Hillman must approve before release (list it in the PR description):
  - zh: `<h3 class="plain">網上閱讀</h3><p>手冊分成十個 Part，Part 01 至 09 是正文，Part 10 是附錄（詞彙表、速查表、學習計劃和官方資料）。每個主題是一篇獨立的文章，可以按需要只讀正在學習的那一篇；手冊首頁列出全部 Part 和主題。內容會不斷更新，每篇文章都標明最後核對的日期。</p>`
  - en: `<h3 class="plain">Reading online</h3><p>The handbook has ten Parts: Parts 01 to 09 are the main text and Part 10 is the appendix (glossary, cheat sheets, study plan and official sources). Each topic is its own article, so you can read just the one you are studying; the handbook home lists every Part and topic. The content is updated over time, and each article shows the date it was last checked.</p>`
  Assert the original paragraph was found (fail loudly if `build.py` wording changed). Section ids for the preface: `preface`, `about-the-author`, `how-to-use-this-handbook`.
- [ ] **Step 5: Run** `.venv/bin/python web_export.py --v2 && .venv/bin/python web_export.py --en && .venv/bin/python -m unittest -v` → PASS; open one fragment from each edition in Chrome to eyeball a diagram.
- [ ] **Step 6: Commit** (`web_export.py test_web_export.py`; output in `build/` is not committed if `build/` is ignored — check `git status`).

### Task 3: `export_site.py` writes posts, not PDFs

**Files:**
- Modify: `~/Desktop/ai-engineer-handbook/export_site.py` (replace `main`; drop PDF copy, `topic_pages`, `intro_entry`, `version`)
- Test: `~/Desktop/ai-engineer-handbook/test_web_export.py` (add)

**Interfaces:**
- Consumes: both manifests and fragment folders from Task 2.
- Produces: in `<repo>/portfolio/`:
  - `public/handbook-content/ai-engineer/<slug>.zh.html` / `.en.html` (+ `preface.*`); the folder is emptied first.
  - `src/data/handbook.json` (the data) and `src/data/handbook.js` = `import handbook from './handbook.json';\nexport default handbook;` (so Node scripts can read the JSON directly). The data:
    ```js
    { edition, checked, contentPath: '/handbook-content/ai-engineer/',
      stats: { parts, topics, diagrams, questions },
      preface: { slug: 'preface', number: '0', zh: Entry, en: Entry },
      parts: [{ number, zh: { title, intro }, en: { title, intro },
                topics: [{ slug, number: '3.1', zh: Entry, en: Entry }] }] }
    // Entry = { title, summary, sections: [{ id, heading }], readingMinutes, hash }
    ```
  - Part 10's English title stays `APPENDIX_TITLE`. `CHECKED` stays.
  - Deletes `<repo>/portfolio/public/downloads/ai-engineer-handbook/` if present.
- [ ] **Step 1: Failing test** `test_export_writes_posts_and_index` (temp dir as fake repo with `portfolio/src/data` + `portfolio/public/downloads/ai-engineer-handbook/x.pdf`): after `export_site.main([tmp])`, 162 `.html` files exist, `x.pdf` folder is gone, `handbook.json` has 10 parts / 80 topics, zh and en entries for each, and `topics[0].slug` of Part 3 is `function-calling-and-tool-use`.
- [ ] **Step 2: Run** → FAIL. **Step 3:** make `main(argv=None)` take argv and implement. **Step 4:** Run → PASS.
- [ ] **Step 5: Real export** into the portfolio worktree: `.venv/bin/python export_site.py ~/Desktop/HillmanChan_portfolio/.claude/worktrees/handbook-blog` (prints counts).
- [ ] **Step 6: Commit** handbook repo (`export_site.py test_web_export.py`, update usage docstrings in both scripts). Portfolio output is committed in Task 8.

---

## Portfolio repo

### Task 4: Post lookup helpers

**Files:**
- Create: `portfolio/src/data/handbookPosts.js`
- Test: `portfolio/src/data/handbookPosts.test.js`

**Interfaces:**
- Consumes: `handbook.js` shape from Task 3.
- Produces:
  - `allPosts(book) -> Post[]` — preface first, then every topic in book order. `Post = { slug, number, part /* 0 for preface */, zh: Entry, en: Entry }`.
  - `findPost(book, slug: string) -> Post | null` — case-insensitive.
  - `neighbours(book, slug) -> { previous: Post|null, next: Post|null }`.
  - `postPath(handbookSlug, postSlug, lang: 'zh'|'en') -> string` (`/handbook/ai-engineer/x` or `/x/en`).
  - `fragmentUrl(book, post, lang) -> string` (`${contentPath}${slug}.${lang}.html?v=${hash}`).
  - `paymentReference(handbookSlug, post: Post|null, lang) -> string` — `ai-engineer__t03-1__en`, preface `ai-engineer__t00-0__zh`, null → `ai-engineer__home__zh`.
- [ ] **Step 1: Failing tests:** `allPosts(handbook).length === 81`; first is `preface`, second is `python-for-ai`; `neighbours(handbook,'function-calling-and-tool-use')` → previous `reasoning-models-and-context-engineering`, next `structured-outputs-and-validation`; `findPost(handbook,'FUNCTION-CALLING-AND-TOOL-USE')` finds it; `findPost(handbook,'nope') === null`; `postPath('ai-engineer','preface','en') === '/handbook/ai-engineer/preface/en'`; the three `paymentReference` forms above; every reference matches `/^[a-z0-9-]+__(t\d{2}-\d{1,2}|home)__(zh|en)$/`.
- [ ] **Step 2–4:** run (FAIL) → implement → run (PASS): `CI=true npx react-scripts test --watchAll=false handbookPosts`
- [ ] **Step 5: Commit**

### Task 5: Support storage helpers

**Files:**
- Modify: `portfolio/src/handbookSupport.js`
- Test: `portfolio/src/handbookSupport.test.js` (create)

**Interfaces:**
- Produces: `rememberReturnPath(slug, path, now?)`, `takeReturnPath(slug, now?) -> string|null` (valid only if it starts with `/handbook/<slug>/`, is < 6 h old, and is forgotten once read). Keeps `goToCheckout`, `markSupported`, `hasSupported`, `rememberLanguage`, `readLanguage`. Removes `rememberPendingDownload`, `takePendingDownload`.
- [ ] **Step 1: Failing tests:** round trip returns the path then `null`; `takeReturnPath ignores paths outside the handbook and expired entries` (`/elsewhere`, `https://evil.example/handbook/ai-engineer/x`, 7 h old → `null`); with `localStorage.setItem` throwing, `rememberReturnPath` doesn't throw and `takeReturnPath` returns `null`.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5: Commit**

### Task 6: `SupportBox`

**Files:**
- Create: `portfolio/src/components/handbook/SupportBox.js`
- Test: `portfolio/src/components/handbook/SupportBox.test.js`

**Interfaces:**
- Consumes: `supportLinks` (+ `isStripeCheckoutUrl`, `isHandbookCheckout`), Task 5 helpers, `paymentReference` (Task 4).
- Produces: `<SupportBox handbookSlug reference returnPath />` — heading "Found this useful?", copy saying the handbook is free and support is optional and one-off and that payment happens on Stripe's checkout so card details never reach this site; buttons `HK$10`, `HK$20` (Payment Links with `client_reference_id`), `Customise` (input 16px, HK$5–5,000, Enter submits, `POST` to `handbookCustom.checkout` with `{amount, reference}`). Before leaving: `rememberReturnPath(handbookSlug, returnPath)` then `goToCheckout(url)` / follow the link. After `hasSupported(slug)`: heading becomes a thank-you, buttons stay. Move `typedAmount`, `openCustomCheckout`, `withReference` out of `HandbookPage.js` into this file.
- [ ] **Step 1: Failing tests:** no `HK$0` button; HK$20 link href has `client_reference_id=ai-engineer__t03-1__en` and is `buy.stripe.com`; clicking it stores the return path; Customise with `4` / `5001` / `12.5` shows the range error and makes no fetch; `35` posts `{amount:35, reference}` and calls `goToCheckout` with the returned `checkout.stripe.com` URL; Worker error message is shown with `role="alert"`; a non-Stripe URL in the reply is refused; no element has a `download` attribute.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5: Commit**

### Task 7: `HandbookPostPage`

**Files:**
- Create: `portfolio/src/components/handbook/HandbookPostPage.js`, `portfolio/src/components/handbook/handbookArticle.css`, `portfolio/src/components/handbook/AuthorBox.js`
- Modify: `portfolio/src/App.js` (routes, lazy like `HandbookPage`), `portfolio/src/components/Seo.js`
- Test: `portfolio/src/components/handbook/HandbookPostPage.test.js`, `portfolio/src/components/Seo.test.js` (add)

**Interfaces:**
- Consumes: Tasks 4–6.
- Produces: routes `/handbook/:slug/:post` (zh) and `/handbook/:slug/:post/en` (en), both inside `<Layout />`. Seo: `seoForHandbookPath(path) -> {title, description} | null` exported from `Seo.js` and used by `Seo`: post title `"<number> <title> | AI Engineer Handbook"`, description = entry `summary`.
- Page layout per the spec sketch and the artifact: breadcrumb; number + title; meta row (reading minutes, "Last checked <date>", language toggle as two links, Copy link button with SVG icon using `navigator.share` when present else `navigator.clipboard.writeText`); desktop left column = book contents grouped by Part with current post highlighted (`aria-current="page"`); desktop right column = "On this page" from `sections`, highlighting the section in view (IntersectionObserver; skip when unavailable); on < `lg` both collapse into `<details>` bars under the title; article = fetched fragment in `<div className="handbook-article">` via `dangerouslySetInnerHTML` (generated, trusted content only); then `SupportBox` with `reference = paymentReference(slug, post, lang)` and `returnPath = current path`; `AuthorBox` (uses `src/assets/profile_pic.jpg`, name, one line, link to `/about`); previous/next cards. `<html lang>`-appropriate `lang` attribute on the article. Injects `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+HK:wght@400;500;700&display=swap">` once (id-guarded).
- `handbookArticle.css` (plain CSS — Tailwind does not scan the fragments): typography for `h3.sub`, `p`, lists, tables (wrapped scroll), `pre`/`code` (port the token colours from `~/Desktop/ai-engineer-handbook/style.css` lines 138–148 scoped to `.handbook-article pre`), `figure.diagram` as a white rounded card in both themes (`.dark .handbook-article …` for dark), `figcaption`, `.pill`/legend styles needed by the preface. Code blocks and tables scroll inside their own box.
- [ ] **Step 1: Failing tests** (mock `fetch`; MemoryRouter as in `HandbookPage.test.js`):
  - renders `3.1` + title, 10 "On this page" links whose `href`s are `#` + manifest ids, and the fetched HTML inside `.handbook-article`;
  - previous/next links point to the Task 4 neighbours; at `/…/function-calling-and-tool-use/en` the toggle's 繁體中文 link is `/handbook/ai-engineer/function-calling-and-tool-use` and the fetch URL ends `.en.html?v=<hash>`;
  - `a fragment request answered with the site's index.html is treated as an error`: response body starting `<!DOCTYPE html>` or containing `<div id="root"` → error message + Retry button; Retry refetches; non-OK status → same;
  - `unknown or oddly written post addresses`: `/handbook/ai-engineer/nope` and `/handbook/ai-engineer/nope/en` → address becomes `/handbook/ai-engineer`; `/handbook/ai-engineer/Function-Calling-And-Tool-Use` → address becomes the lower-case path;
  - `the post page loads the Noto Sans HK stylesheet once` (render twice → one `<link>`);
  - Copy link uses `navigator.share` when defined, else clipboard; no element with a `download` attribute; no emoji characters in the rendered text (`/\p{Extended_Pictographic}/u`);
  - `Seo.test.js`: `seoForHandbookPath('/handbook/ai-engineer/function-calling-and-tool-use/en')` returns the EN title and summary.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Look at it.** `npm start`, open a zh and an en post (one with a wide table, e.g. the glossary) at desktop and 390px width, light and dark; confirm no sideways page scroll and readable diagrams. (See memory `reference-headless-chrome-screenshots` if screenshots are needed.)
- [ ] **Step 6: Commit**

### Task 8: Handbook home becomes the contents page

**Files:**
- Modify: `portfolio/src/components/HandbookPage.js` (remove `DownloadDialog`, `ThanksDialog` download parts, `TopicList` PDF links, PDF copy), `portfolio/src/components/HandbookIndexPage.js`, `portfolio/src/data/handbooks.js` (summary wording; remove `pdfUrl`, `releasedParts`), `portfolio/src/components/Seo.js` (handbook descriptions), `portfolio/src/data/handbook.js`, `handbook.json` + `portfolio/public/handbook-content/**` (Task 3 output, now committed), delete `portfolio/public/downloads/ai-engineer-handbook/`
- Test: rewrite `portfolio/src/components/HandbookPage.test.js`

**Interfaces:**
- Consumes: Tasks 4–6.
- Produces: home shows header, stats (`parts`, `topics`, `diagrams`, `Q&As`), "Read the preface" link, language toggle (remembered via `rememberLanguage`), each Part card with "Start reading" → first topic and every topic as a link to its post in the chosen language (with reading minutes), `SupportBox` at the bottom with `paymentReference(slug, null, lang)` and `returnPath = /handbook/ai-engineer`. On `?thanks=1`: `markSupported`, thank-you dialog; if `takeReturnPath` gives a path, a "Back to <post title>" link to it; then drop `?thanks=1` (existing `navigate(pathname, {replace:true})` pattern, StrictMode-safe).
- [ ] **Step 1: Failing tests:** no `a[href*=".pdf"]`, no `[download]`, no text matching `/download|PDF/i` on `/handbook` and `/handbook/ai-engineer`; 80 topic links with `/handbook/ai-engineer/<slug>` hrefs, `/en` hrefs after choosing English (and the choice survives a remount); each Part's "Start reading" → its first topic; preface link; `?thanks=1` with a remembered `/handbook/ai-engineer/git` → dialog with "Back to" link to it and address loses `?thanks=1`; `thanks dialog without a remembered post` (storage throwing) → dialog without back link, no crash; StrictMode variant thanks only once.
- [ ] **Step 2–4:** FAIL → implement → PASS; also run the whole suite `CI=true npx react-scripts test --watchAll=false` → all green.
- [ ] **Step 5: Commit** (includes the Task 3 export output and the PDF folder deletion).

### Task 9: Static pages for link previews, sitemap, deploy, service worker

**Files:**
- Create: `portfolio/scripts/prerender-handbook.mjs`, `portfolio/scripts/prerender-handbook.test.mjs`
- Modify: `portfolio/package.json` (`"postbuild": "node scripts/prerender-handbook.mjs"`), `scripts/generate-portfolio-sitemap.mjs` (+ its test if present), `.github/workflows/deploy.yml`, `portfolio/public/sw.js` (`CACHE` → `portfolio-shell-v5`)

**Interfaces:**
- Consumes: `src/data/handbook.json` (Task 3; read with `fs`, not by importing the CRA module), fragments in `build/handbook-content/`, `build/index.html`.
- Produces:
  - `pageFor(template: string, page: {path, title, description, lang: 'zh-HK'|'en', alternates: {zh, en}, bodyHtml, type: 'article'|'website'}) -> string` — sets `<html lang>`, `<title>`, `meta[name=description]`, `link[rel=canonical]` (`https://hillmanchan.com` + path), `og:title/description/url/type/image` (`https://hillmanchan.com/port_logo.png`), `twitter:card=summary`, two `link[rel=alternate][hreflang]` + `x-default` (zh), JSON-LD `Article` (`headline`, `author` Hillman Chan, `dateModified` = `checked`, `inLanguage`), and puts `<article>` + `<h1>` + `bodyHtml` inside `<div id="root">`. All inserted text HTML-escaped.
  - `plan(book) -> [{key: 'handbook/ai-engineer/<slug>[/en]' | 'handbook/ai-engineer', file: '_prerender/<key>/index.html', page}]` — 162 posts + home.
  - Writes `build/_prerender/**/index.html` and `build/_prerender/manifest.json` (`[{key, file}]`).
  - `deploy.yml`: general `s3 sync` adds `--exclude "_prerender/*"`; a new step after it reads the manifest and runs `aws s3 cp <file> s3://$S3_BUCKET/<key> --content-type "text/html; charset=utf-8" --cache-control "no-cache, no-store, must-revalidate" --metadata-directive REPLACE` for each (one `aws s3 cp` per page is fine at 163 pages; or `xargs -P 8`).
  - Sitemap: all 162 post URLs.
  - `sw.js`: navigations under `/handbook/` stay network-first but are **not** written to the `/index.html` cache (a post's HTML must not become the offline shell).
- [ ] **Step 1: Failing tests** (`node --test portfolio/scripts/prerender-handbook.test.mjs`): `plan(handbook).length === 163`; the 3.1 EN page has `<html lang="en"`, `og:title` `3.1 Function Calling and Tool Use | AI Engineer Handbook`, canonical `https://hillmanchan.com/handbook/ai-engineer/function-calling-and-tool-use/en`, `hreflang="zh-HK"` alternate to the zh path, and the fragment's first heading text inside `#root`; a title containing `<script>` comes out escaped; the template's original `<title>` appears exactly once (replaced, not duplicated). Sitemap test: contains both 3.1 URLs.
- [ ] **Step 2–4:** FAIL → implement → PASS. Run `cd portfolio && npm run build` and check `build/_prerender/manifest.json` has 163 entries.
- [ ] **Step 5:** `node --test portfolio/public/games/pwa.test.mjs` → PASS after the SW change.
- [ ] **Step 6: Commit**

### Task 10: Worker — per-post payments and PDF redirects

**Files:**
- Modify: `infrastructure/cloudflare/handbook-downloads/worker.mjs`, `worker.test.mjs`, `README.md`, `schema.sql`
- Create: `infrastructure/cloudflare/handbook-downloads/migrations/0002_payments_topic.sql` (`ALTER TABLE payments ADD COLUMN topic TEXT;`)

**Interfaces:**
- Produces:
  - `parseReference(text) -> {slug, part: number|null, topic: string|null, lang} | null` accepting `__pNN__` (topic null), `__tNN-K__` (part NN, topic `"N.K"`; `t00-0` → part 0, topic `"0"`), `__home__` (part null, topic `"home"`). Used by `checkoutRequest` and `paymentFrom` (which now also returns `topic`); webhook insert includes `topic`.
  - `PART_FIRST_POST = {0:'preface',1:'python-for-ai',2:'llm-fundamentals',3:'function-calling-and-tool-use',4:'llmops-fundamentals',5:'responsible-ai-practices',6:'ml-fundamentals-and-metrics',7:'target',8:'guide-to-answering-technical-questions',9:'overview-choosing-projects-and-planning-the-order',10:'glossary'}` (must equal Task 3's first slug of each Part — if Task 1's `slugs.json` overrode one, use the override).
  - `/downloads/ai-engineer-handbook/<file>` → `301` to `https://hillmanchan.com/handbook/ai-engineer/<first post>[/en]`; unknown file → 301 to `/handbook/ai-engineer`. Download counting and the download rate limits are removed; `recordDownload`, `parseDownload` can go (keep the `downloads` table).
  - Customise checkout `success_url` stays `/handbook/<slug>?thanks=1`; `custom_text[submit][message]` becomes `Optional one-off contribution. The handbook is free to read whether or not you pay.`
- [ ] **Step 1: Failing tests:** `parseReference` cases above + rejects `ai-engineer__t3-1__zh`, `other__home__zh`; checkout accepts `ai-engineer__t03-1__en` and `ai-engineer__home__zh`; webhook stores `part=3, topic='3.1'` for a t-reference and `part=2, topic=null` for an old p-reference (extend the D1 fake to capture bound values); `old PDF links with a version query redirect to the right post` (`/downloads/ai-engineer-handbook/AI_Engineer_Handbook_03_Agents_EN.pdf?v=abc` → 301 `…/function-calling-and-tool-use/en`; `_00_Intro.pdf` → `…/preface`); checkout text contains `free to read` and not `download`. Update or delete the old download tests.
- [ ] **Step 2–4:** FAIL → implement → PASS: `node --test infrastructure/cloudflare/handbook-downloads/worker.test.mjs`
- [ ] **Step 5:** README: describe redirects, the new reference forms, the migration command, and a per-topic payments query (`SELECT topic, lang, COUNT(*), SUM(amount)/100.0 FROM payments GROUP BY 1,2`).
- [ ] **Step 6: Commit**

### Task 11: Release (only after Hillman approves the preface wording and says to merge)

- [ ] **Step 1:** Full checks: `.venv/bin/python -m unittest` (handbook), `CI=true npx react-scripts test --watchAll=false`, `npm run build` (portfolio), all `node --test` files above. Report results verbatim.
- [ ] **Step 2:** Push `feat/handbook-blog`, open PR with: summary, the preface draft wording for approval, release order below. **Stop and wait** for Hillman's go-ahead.
- [ ] **Step 3 (on go-ahead):** D1 migration: `cd infrastructure/cloudflare/handbook-downloads && npx wrangler d1 execute hillmanchan-handbook --remote --file migrations/0002_payments_topic.sql`, then `--command "PRAGMA table_info(payments)"` shows `topic`.
- [ ] **Step 4:** `npx wrangler deploy` (Worker). Check: `curl -sI https://hillmanchan.com/downloads/ai-engineer-handbook/AI_Engineer_Handbook_03_Agents.pdf` → `301` with the post `location`.
- [ ] **Step 5:** Merge the PR (only when told); wait for the Deploy workflow; then `aws s3 rm s3://hillmanportfolio1/downloads/ai-engineer-handbook/ --recursive`.
- [ ] **Step 6:** Verify live: `curl -s https://hillmanchan.com/handbook/ai-engineer/function-calling-and-tool-use | grep og:title` shows the post title; `curl -sI …/function-calling-and-tool-use/en` → `content-type: text/html`; open home, a post (zh/en), Customise → Stripe page opens (cancel), in a real browser. Ask Hillman to paste one post link into WhatsApp to confirm the preview.
- [ ] **Step 7:** Commit the handbook repo's `feat/web-export` into `expanded-edition` (fast-forward), and update memory `project-ai-engineer-handbook.md` / `project-handbook-stripe-support.md` with the new release flow.
