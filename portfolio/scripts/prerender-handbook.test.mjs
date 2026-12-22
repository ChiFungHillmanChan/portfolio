import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { movedAddresses, pageFor, plan, planNotes, homeMetadata, writePrerender } from './prerender-handbook.mjs';
import { postTitle } from '../src/data/handbookTitles.mjs';

const publicDir = new URL('../public/', import.meta.url);
const book = JSON.parse(readFileSync(new URL('../src/data/handbook.json', import.meta.url), 'utf8'));
const notes = JSON.parse(readFileSync(new URL('../src/data/notes.json', import.meta.url), 'utf8'));
const template = readFileSync(new URL('index.html', publicDir), 'utf8');
const seoSource = readFileSync(new URL('../src/components/Seo.js', import.meta.url), 'utf8');
const readFragment = (slug, lang) =>
  readFileSync(new URL(`.${book.contentPath}${slug}.${lang}.html`, publicDir), 'utf8');

const entries = plan(book, { readFragment, seoSource });
const entryFor = (key) => entries.find((entry) => entry.key === key);
const count = (html, pattern) => (html.match(pattern) || []).length;
const attr = (html, selector) => {
  const match = html.match(new RegExp(`<(?:meta|link)\\b[^>]*${selector}[^>]*>`));
  assert.ok(match, `no tag for ${selector}`);
  return (match[0].match(/\b(?:content|href)="([^"]*)"/) || [])[1];
};

test('one page per post and language, plus the handbook home', () => {
  assert.equal(entries.length, 163);
  assert.equal(new Set(entries.map((entry) => entry.key)).size, 163);
  assert.ok(entries.every((entry) => entry.file === `_prerender/${entry.key}/index.html`));
  assert.ok(entryFor('handbook/ai-engineer'));
  assert.ok(entryFor('handbook/ai-engineer/preface'));
  assert.ok(entryFor('handbook/ai-engineer/preface/en'));
  assert.ok(entryFor('handbook/ai-engineer/function-calling-and-tool-use/en'));
});

test('the 3.1 English page carries its own preview tags and article text', () => {
  const html = pageFor(template, entryFor('handbook/ai-engineer/function-calling-and-tool-use/en').page);
  const url = 'https://hillmanchan.com/handbook/ai-engineer/function-calling-and-tool-use/en';

  assert.match(html, /<html lang="en"/);
  assert.equal(attr(html, 'property="og:title"'), '3.1 Function Calling and Tool Use | AI Engineer Handbook');
  assert.match(html, /<title>3\.1 Function Calling and Tool Use \| AI Engineer Handbook<\/title>/);
  assert.equal(attr(html, 'rel="canonical"'), url);
  assert.equal(attr(html, 'property="og:url"'), url);
  assert.equal(attr(html, 'property="og:type"'), 'article');
  assert.equal(attr(html, 'property="og:image"'), 'https://hillmanchan.com/port_logo.png');
  assert.equal(attr(html, 'name="twitter:card"'), 'summary');
  const summary = book.parts[2].topics[0].en.summary;
  assert.equal(attr(html, 'name="description"'), summary.replace(/"/g, '&quot;'));
  assert.equal(attr(html, 'hreflang="zh-HK"'), 'https://hillmanchan.com/handbook/ai-engineer/function-calling-and-tool-use');
  assert.equal(attr(html, 'hreflang="en"'), url);
  assert.equal(attr(html, 'hreflang="x-default"'), 'https://hillmanchan.com/handbook/ai-engineer/function-calling-and-tool-use');

  const root = html.slice(html.indexOf('<div id="root">'), html.indexOf('</main>'));
  assert.match(root, /^<div id="root"><main class="prerendered"><article lang="en"><h1>3\.1 Function Calling and Tool Use<\/h1>/);
  assert.match(root, /<span>Concept<\/span>/, 'the fragment\'s first heading is inside #root');
});

test('the Chinese page is zh-HK and points back at the English one', () => {
  const html = pageFor(template, entryFor('handbook/ai-engineer/function-calling-and-tool-use').page);
  assert.match(html, /<html lang="zh-HK"/);
  assert.equal(attr(html, 'rel="canonical"'), 'https://hillmanchan.com/handbook/ai-engineer/function-calling-and-tool-use');
  assert.equal(attr(html, 'hreflang="en"'), 'https://hillmanchan.com/handbook/ai-engineer/function-calling-and-tool-use/en');
  assert.match(html, /<article lang="zh-HK">/);
});

test('titles follow the same rule as the open tab; the preface has no number', () => {
  const topic = { ...book.parts[2].topics[0], part: 3 };
  assert.equal(entryFor('handbook/ai-engineer/function-calling-and-tool-use').page.title, postTitle(topic, 'zh', 'AI Engineer Handbook'));
  assert.equal(entryFor('handbook/ai-engineer/preface/en').page.title, 'Preface and Guide | AI Engineer Handbook');
  assert.equal(entryFor('handbook/ai-engineer/preface').page.title, `${book.preface.zh.title} | AI Engineer Handbook`);
});

test('the handbook home uses the metadata Seo.js gives it', () => {
  const home = homeMetadata(seoSource);
  assert.equal(home.title, 'AI Engineer Handbook (free) | Hillman Chan');
  assert.match(home.description, /^The AI 軟件工程師完整學習手冊, a free handbook/);

  const html = pageFor(template, entryFor('handbook/ai-engineer').page);
  assert.equal(attr(html, 'property="og:title"'), home.title);
  assert.equal(attr(html, 'property="og:type"'), 'website');
  assert.equal(attr(html, 'rel="canonical"'), 'https://hillmanchan.com/handbook/ai-engineer');
  assert.match(html, /<a href="\/handbook\/ai-engineer\/function-calling-and-tool-use\/en"[ >]/);
  assert.doesNotMatch(html, /hreflang=/, 'the home has one address for both languages');
  assert.throws(() => homeMetadata('const PAGE_METADATA = {};'), /handbook\/ai-engineer/);
});

test('the template\'s tags are replaced, never duplicated', () => {
  const html = pageFor(template, entryFor('handbook/ai-engineer/function-calling-and-tool-use/en').page);
  assert.equal(count(html, /<title>/g), 1);
  assert.doesNotMatch(html, /<title>Hillman Chan \| Software Engineer<\/title>/);
  for (const tag of ['name="description"', 'property="og:title"', 'property="og:description"', 'property="og:type"',
    'property="og:url"', 'property="og:image"', 'name="twitter:card"', 'name="twitter:title"',
    'name="twitter:description"', 'name="twitter:image"', 'rel="canonical"']) {
    assert.equal(count(html, new RegExp(`<(?:meta|link)\\b[^>]*${tag}`, 'g')), 1, tag);
  }
  assert.equal(count(html, /<div id="root">/g), 1);
  assert.match(html, /<meta property="og:site_name" content="Hillman Chan"/, 'unrelated tags stay');
});

test('inserted text is escaped and the fragment goes in verbatim', () => {
  const html = pageFor(template, {
    path: '/handbook/ai-engineer/x',
    title: 'A <script>alert(1)</script> "quoted" & title',
    description: 'Costs $5 & "more" </script>',
    lang: 'en',
    alternates: { zh: '/handbook/ai-engineer/x', en: '/handbook/ai-engineer/x/en' },
    heading: '<b>Heading</b>',
    bodyHtml: '<p>Price: $& and $\' and $1 $$</p>',
    type: 'article',
    dateModified: '2026-11-28',
  });
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /<title>A &lt;script&gt;alert\(1\)&lt;\/script&gt; &quot;quoted&quot; &amp; title<\/title>/);
  assert.match(html, /<h1>&lt;b&gt;Heading&lt;\/b&gt;<\/h1>/);
  assert.match(html, /<p>Price: \$& and \$' and \$1 \$\$<\/p>/);

  const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(ld, 'JSON-LD present');
  assert.doesNotMatch(ld[1], /<\//, 'no closing tag can end the JSON-LD early');
  const data = JSON.parse(ld[1]);
  assert.equal(data['@type'], 'Article');
  assert.equal(data.headline, 'A <script>alert(1)</script> "quoted" & title');
  assert.equal(data.author.name, 'Hillman Chan');
  assert.equal(data.dateModified, '2026-11-28');
  assert.equal(data.inLanguage, 'en');
});

test('the 3.1 page\'s JSON-LD is an Article dated by the handbook check date', () => {
  const html = pageFor(template, entryFor('handbook/ai-engineer/function-calling-and-tool-use').page);
  const data = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(data.dateModified, book.checked);
  assert.equal(data.inLanguage, 'zh-HK');
  assert.equal(data.mainEntityOfPage, 'https://hillmanchan.com/handbook/ai-engineer/function-calling-and-tool-use');
});

test('pageFor refuses a template without the root element', () => {
  assert.throws(() => pageFor('<html><head><title>x</title></head><body></body></html>',
    entryFor('handbook/ai-engineer').page), /root/);
});

test('a missing fragment fails the build instead of shipping an empty page', () => {
  assert.throws(() => plan(book, { readFragment: () => { throw new Error('ENOENT nope'); }, seoSource }), /ENOENT/);
});

test('writePrerender writes every page and a manifest of S3 key to file', () => {
  const buildDir = mkdtempSync(join(tmpdir(), 'prerender-'));
  try {
    writeFileSync(join(buildDir, 'index.html'), template);
    symlinkSync(new URL('handbook-content', publicDir).pathname, join(buildDir, 'handbook-content'));
    const manifest = writePrerender({ buildDir, book, notes, seoSource });

    const written = JSON.parse(readFileSync(join(buildDir, '_prerender', 'manifest.json'), 'utf8'));
    assert.deepEqual(written, manifest);
    assert.equal(written.length, 163 + 1 + notes.length * 2);
    assert.ok(written.some(({ key }) => key === 'blogs'));
    assert.ok(written.every(({ key, file }) => Object.keys({ key, file }).length === 2 && existsSync(join(buildDir, file))));
    const page = readFileSync(join(buildDir, '_prerender/handbook/ai-engineer/function-calling-and-tool-use/en/index.html'), 'utf8');
    assert.match(page, /og:title" content="3\.1 Function Calling and Tool Use \| AI Engineer Handbook"/);
  } finally {
    rmSync(buildDir, { recursive: true, force: true });
  }
});

test('the blog list and each post in both languages get their own page', () => {
  const pages = planNotes(notes, { seoSource });
  const page = (key) => pages.find((entry) => entry.key === key).page;
  assert.equal(pages.length, 1 + notes.length * 2);
  assert.equal(new Set(pages.map((entry) => entry.key)).size, pages.length);

  const list = pageFor(template, page('blogs'));
  assert.equal(attr(list, 'property="og:title"'), 'Blogs | Hillman Chan');
  assert.match(list, /<a href="\/blogs\/ai-income\/en"[ >]/);

  const note = notes.find(({ slug }) => slug === 'ai-income');
  const zh = pageFor(template, page('blogs/ai-income'));
  assert.match(zh, /<html lang="zh-HK"/);
  assert.equal(attr(zh, 'property="og:title"'), `${note.zh.title} | Hillman Chan`);
  assert.equal(attr(zh, 'name="description"'), note.zh.summary);
  assert.equal(attr(zh, 'rel="canonical"'), 'https://hillmanchan.com/blogs/ai-income');
  assert.equal(attr(zh, 'hreflang="en"'), 'https://hillmanchan.com/blogs/ai-income/en');
  assert.ok(zh.includes(note.zh.html), 'the article text is in the page');
  const data = JSON.parse(zh.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(data.datePublished, note.date);
  const picture = `https://hillmanchan.com${note.image}`;
  assert.equal(attr(zh, 'property="og:image"'), picture);
  assert.equal(attr(zh, 'name="twitter:card"'), 'summary_large_image');
  assert.equal(data.image, picture);
  assert.match(zh, /<figure><img src="\/note-images\/[^"]+" alt="[^"]+"[^>]*><figcaption>圖片由 AI 生成<\/figcaption>/);
  assert.match(pageFor(template, page('blogs/ai-income/en')), /<html lang="en"/);
});

test('every old /notes address leads to a page that exists', () => {
  const pages = new Set(planNotes(notes, { seoSource }).map(({ page }) => `https://hillmanchan.com${page.path}`));
  const moved = movedAddresses();
  assert.equal(moved.length, 13);
  assert.deepEqual(moved[0], { key: 'notes', to: 'https://hillmanchan.com/blogs' });
  assert.ok(moved.some(({ key }) => key === 'notes/ai-income/en'));
  for (const { key, to } of moved) assert.ok(pages.has(to), `${key} -> ${to}`);
});

test('the "enable JavaScript" notice is left out, so bots do not index it', () => {
  assert.match(template, /<noscript>/, 'the template still has it for the plain SPA');
  for (const key of ['handbook/ai-engineer', 'handbook/ai-engineer/function-calling-and-tool-use/en']) {
    const html = pageFor(template, entryFor(key).page);
    assert.doesNotMatch(html, /noscript|enable JavaScript/i, key);
  }
});

// The static article is for readers that do not run JavaScript. With JavaScript the page shows
// nothing until React renders, as on every other page, instead of the article flashing first.
test('with JavaScript the prerendered article is hidden; React\'s own <main> is not', () => {
  const html = pageFor(template, entryFor('handbook/ai-engineer/function-calling-and-tool-use/en').page);
  const prerendered = (dom) => dom.window.document.querySelector('#root > main.prerendered');

  const withJs = new JSDOM(html, { runScripts: 'dangerously' });
  assert.ok(withJs.window.document.documentElement.classList.contains('js'));
  assert.equal(withJs.window.getComputedStyle(prerendered(withJs)).display, 'none');
  const app = withJs.window.document.createElement('main');
  withJs.window.document.getElementById('root').replaceChildren(app);
  assert.notEqual(withJs.window.getComputedStyle(app).display, 'none', 'the app\'s <main> under #root stays visible');

  const withoutJs = new JSDOM(html);
  assert.equal(withoutJs.window.document.documentElement.classList.contains('js'), false);
  assert.notEqual(withoutJs.window.getComputedStyle(prerendered(withoutJs)).display, 'none');
});

test('the home metadata entry in Seo.js says the prerender parses it', () => {
  const at = seoSource.indexOf("'/handbook/ai-engineer': {");
  assert.match(seoSource.slice(Math.max(0, at - 400), at), /prerender-handbook/);
});
