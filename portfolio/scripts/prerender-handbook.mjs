// Static pages for the AI Engineer Handbook and the blog, written after
// `react-scripts build` (postbuild).
//
// Link previews (WhatsApp, Threads, LinkedIn) and search crawlers do not run JavaScript, so on the
// plain SPA every post would show the portfolio home page's title. For the handbook home, the blog
// list and each post in each language this copies build/index.html, sets the page's own <title>, description,
// canonical, og:/twitter: tags, hreflang alternates and JSON-LD, and puts the article text inside
// #root. React replaces that text when it starts (createRoot, not hydrate).
//
// S3 must serve these at extensionless keys, and a folder cannot hold both a file `<slug>` and a
// folder `<slug>/en`, so pages go to build/_prerender/<key>/index.html with a manifest of
// {key, file}. deploy.yml uploads each file to its key; the general sync skips _prerender/.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { postHeading, postTitle } from '../src/data/handbookTitles.mjs';
import { IMAGE_CREDIT, notePath, noteTitle } from '../src/data/notesMeta.mjs';

const SITE = 'https://hillmanchan.com';
const IMAGE = `${SITE}/port_logo.png`;
const AUTHOR = 'Hillman Chan';
// Same slug and name as the ai-engineer entry in src/data/handbooks.js.
const HANDBOOK = { slug: 'ai-engineer', name: 'AI Engineer Handbook' };
const HOME_PATH = `/handbook/${HANDBOOK.slug}`;
const NOTES_PATH = '/blogs';
// Posts that were public under /notes before the blog moved to /blogs. Never add to this list.
const MOVED_FROM_NOTES = ['ai-income', 'freelance-start', 'study-cs-2026', 'interview-cancelled', 'ai-3d-character', 'cantonese-tts'];
const LANGS = { zh: 'zh-HK', en: 'en' };

// The template tags this script owns. Each is removed from the template and written again once.
const MANAGED_META = ['description', 'og:type', 'og:title', 'og:description', 'og:url', 'og:image',
  'twitter:card', 'twitter:title', 'twitter:description', 'twitter:image'];

export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const postPath = (slug, lang) => (lang === 'en' ? `${HOME_PATH}/${slug}/en` : `${HOME_PATH}/${slug}`);

// The title and description of the handbook home and the blog list are the ones Seo.js sets in the
// browser. Seo.js is JSX in the CRA bundle, so the entry is read from its source, not imported.
export function homeMetadata(seoSource, path = HOME_PATH) {
  const literal = "'((?:[^'\\\\]|\\\\.)*)'";
  const match = new RegExp(`'${path}':\\s*\\{\\s*title:\\s*${literal},\\s*description:\\s*${literal},?\\s*\\}`)
    .exec(seoSource);
  if (!match) throw new Error(`PAGE_METADATA['${path}'] (title, description) not found in Seo.js`);
  const unescape = (text) => text.replace(/\\(.)/g, '$1');
  return { title: unescape(match[1]), description: unescape(match[2]) };
}

function headTags(page) {
  const url = SITE + page.path;
  const image = page.image ? SITE + page.image : IMAGE;
  const meta = (key, name, content) => `<meta ${key}="${name}" content="${escapeHtml(content)}">`;
  const tags = [
    meta('name', 'description', page.description),
    `<link rel="canonical" href="${escapeHtml(url)}">`,
    meta('property', 'og:type', page.type),
    meta('property', 'og:title', page.title),
    meta('property', 'og:description', page.description),
    meta('property', 'og:url', url),
    meta('property', 'og:image', image),
    meta('name', 'twitter:card', page.image ? 'summary_large_image' : 'summary'),
    meta('name', 'twitter:title', page.title),
    meta('name', 'twitter:description', page.description),
    meta('name', 'twitter:image', image),
  ];
  if (page.alternates) {
    const link = (hreflang, path) => `<link rel="alternate" hreflang="${hreflang}" href="${escapeHtml(SITE + path)}">`;
    tags.push(link(LANGS.zh, page.alternates.zh), link(LANGS.en, page.alternates.en), link('x-default', page.alternates.zh));
  }
  if (page.type === 'article') {
    const data = {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: page.title,
      description: page.description,
      author: { '@type': 'Person', name: AUTHOR, url: SITE },
      ...(page.datePublished && { datePublished: page.datePublished }),
      dateModified: page.dateModified,
      inLanguage: page.lang,
      mainEntityOfPage: url,
      image,
    };
    // < keeps any "</script>" or "<!--" in a title from ending the script element early.
    const json = JSON.stringify(data).replace(/</g, '\\u003c');
    tags.push(`<script type="application/ld+json">${json}</script>`);
  }
  return tags.join('');
}

// One finished page. Every replacement uses a function, so `$&` or `$1` in a title or in the
// article is inserted as written, never read as a replacement pattern.
export function pageFor(template, page) {
  const managed = new RegExp(`<meta\\b[^>]*\\b(?:name|property)="(?:${MANAGED_META.join('|')})"[^>]*>`, 'g');
  let html = template
    .replace(managed, () => '')
    // "You need to enable JavaScript" would be indexed as the page's text; the article is there.
    .replace(/<noscript>[\s\S]*?<\/noscript>/g, () => '')
    .replace(/<link\b[^>]*\brel="(?:canonical|alternate)"[^>]*>/g, () => '');

  if (!/<html\b[^>]*>/.test(html)) throw new Error('template has no <html> element');
  html = html.replace(/<html\b[^>]*>/, (tag) => {
    const rest = tag.slice(5, -1).replace(/\s+lang="[^"]*"/, '');
    return `<html lang="${escapeHtml(page.lang)}"${rest}>`;
  });

  if (!/<title>[\s\S]*?<\/title>/.test(html)) throw new Error('template has no <title> element');
  html = html.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escapeHtml(page.title)}</title>${headTags(page)}`);

  const root = '<div id="root"></div>';
  if (!html.includes(root)) throw new Error('template has no empty <div id="root"></div>');
  const article = page.type === 'article'
    ? `<article lang="${escapeHtml(page.lang)}"><h1>${escapeHtml(page.heading)}</h1>${page.bodyHtml}</article>`
    : page.bodyHtml;
  // class="prerendered": public/index.html hides it when JavaScript runs, until React replaces it.
  return html.replace(root, () => `<div id="root"><main class="prerendered">${article}</main></div>`);
}

function homeBody(book, home) {
  const item = (post) => {
    const zh = `<a href="${postPath(post.slug, 'zh')}">${escapeHtml(postHeading(post, 'zh'))}</a>`;
    const en = `<a href="${postPath(post.slug, 'en')}" lang="en">${escapeHtml(postHeading(post, 'en'))}</a>`;
    return `<li>${zh} / ${en}</li>`;
  };
  const parts = book.parts.map((part) => {
    const topics = part.topics.map((topic) => item({ ...topic, part: part.number })).join('');
    return `<section><h2>Part ${escapeHtml(part.number)}: ${escapeHtml(part.zh.title)}</h2>`
      + `<p>${escapeHtml(part.zh.intro)}</p><ul>${topics}</ul></section>`;
  });
  return `<h1>${escapeHtml(HANDBOOK.name)}</h1><p>${escapeHtml(home.description)}</p>`
    + `<ul>${item({ ...book.preface, part: 0 })}</ul>${parts.join('')}`;
}

const pageEntry = (path, page) => {
  const key = path.slice(1);
  return { key, file: `_prerender/${key}/index.html`, page: { path, ...page } };
};

// Every handbook page to write: the handbook home, then the preface and each topic in zh and en.
// readFragment(slug, lang) returns the post's HTML fragment; a missing one throws, so the build
// fails rather than shipping an empty post.
export function plan(book, { readFragment, seoSource }) {
  const home = homeMetadata(seoSource);
  const posts = [{ ...book.preface, part: 0 },
    ...book.parts.flatMap((part) => part.topics.map((topic) => ({ ...topic, part: part.number })))];

  return [
    pageEntry(HOME_PATH, {
      title: home.title,
      description: home.description,
      lang: LANGS.zh,
      alternates: null,
      bodyHtml: homeBody(book, home),
      type: 'website',
    }),
    ...posts.flatMap((post) => ['zh', 'en'].map((lang) => pageEntry(postPath(post.slug, lang), {
      title: postTitle(post, lang, HANDBOOK.name),
      description: post[lang].summary,
      lang: LANGS[lang],
      alternates: { zh: postPath(post.slug, 'zh'), en: postPath(post.slug, 'en') },
      heading: postHeading(post, lang),
      bodyHtml: readFragment(post.slug, lang),
      type: 'article',
      dateModified: book.checked,
    }))),
  ];
}

const noteFigure = (note, lang) => (note.image
  ? `<figure><img src="${escapeHtml(note.image)}" alt="${escapeHtml(note[lang].imageAlt)}" width="1600" height="900">`
    + `<figcaption>${escapeHtml(IMAGE_CREDIT[lang])}</figcaption></figure>`
  : '');

// The blog: the list, then each post in zh and en.
export function planNotes(notes, { seoSource }) {
  const list = homeMetadata(seoSource, NOTES_PATH);
  const items = notes.map((note) => `<li><a href="${notePath(note.slug, 'zh')}">${escapeHtml(note.zh.title)}</a> / `
    + `<a href="${notePath(note.slug, 'en')}" lang="en">${escapeHtml(note.en.title)}</a>`
    + `<p>${escapeHtml(note.zh.summary)}</p></li>`).join('');

  return [
    pageEntry(NOTES_PATH, {
      title: list.title,
      description: list.description,
      lang: LANGS.zh,
      alternates: null,
      bodyHtml: `<h1>Blogs</h1><p>${escapeHtml(list.description)}</p><ul>${items}</ul>`,
      type: 'website',
    }),
    ...notes.flatMap((note) => ['zh', 'en'].map((lang) => pageEntry(notePath(note.slug, lang), {
      title: noteTitle(note, lang),
      description: note[lang].summary,
      lang: LANGS[lang],
      alternates: { zh: notePath(note.slug, 'zh'), en: notePath(note.slug, 'en') },
      heading: note[lang].title,
      bodyHtml: noteFigure(note, lang) + note[lang].html,
      image: note.image,
      type: 'article',
      datePublished: note.date,
      dateModified: note.date,
    }))),
  ];
}

// The old S3 keys and where each one now leads. deploy.yml uploads them as website redirects (301).
export function movedAddresses() {
  const pages = ['', ...MOVED_FROM_NOTES.flatMap((slug) => [`/${slug}`, `/${slug}/en`])];
  return pages.map((page) => ({ key: `notes${page}`, to: `${SITE}${NOTES_PATH}${page}` }));
}

// Writes build/_prerender/**/index.html, manifest.json and redirects.json; returns the manifest.
export function writePrerender({ buildDir, book, notes, seoSource }) {
  const template = readFileSync(join(buildDir, 'index.html'), 'utf8');
  const readFragment = (slug, lang) =>
    readFileSync(join(buildDir, book.contentPath, `${slug}.${lang}.html`), 'utf8');
  const entries = [...plan(book, { readFragment, seoSource }), ...planNotes(notes, { seoSource })];

  const outDir = join(buildDir, '_prerender');
  rmSync(outDir, { recursive: true, force: true });
  for (const { file, page } of entries) {
    const target = join(buildDir, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, pageFor(template, page));
  }
  const manifest = entries.map(({ key, file }) => ({ key, file }));
  writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(join(outDir, 'redirects.json'), `${JSON.stringify(movedAddresses(), null, 2)}\n`);
  return manifest;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const manifest = writePrerender({
    buildDir: fileURLToPath(new URL('../build/', import.meta.url)),
    book: JSON.parse(read('../src/data/handbook.json')),
    notes: JSON.parse(read('../src/data/notes.json')),
    seoSource: read('../src/components/Seo.js'),
  });
  console.log(`prerender-handbook: wrote ${manifest.length} handbook and blog pages to build/_prerender/`);
}
