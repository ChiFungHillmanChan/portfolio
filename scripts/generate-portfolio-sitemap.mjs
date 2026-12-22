import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SITE_ORIGIN = 'https://hillmanchan.com';
const STATIC_PATHS = [
  '/',
  '/room',
  '/portfolio',
  '/about',
  '/projects',
  '/contact',
  '/handbook',
  '/handbook/ai-engineer',
  '/blogs',
  '/my-offer/services',
  '/my-offer/coaching',
  '/my-offer/coffee',
];

// Every AI Engineer Handbook post, Chinese then English: the preface, then each topic in book order.
function handbookPostPaths(book) {
  if (!book) return [];
  const slugs = [book.preface.slug, ...book.parts.flatMap((part) => part.topics.map((topic) => topic.slug))];
  return slugs.flatMap((slug) => [`/handbook/ai-engineer/${slug}`, `/handbook/ai-engineer/${slug}/en`]);
}

export function buildSitemap(projects, handbook, notes = []) {
  const paths = [
    ...STATIC_PATHS,
    ...handbookPostPaths(handbook),
    ...notes.flatMap(({ slug }) => [`/blogs/${slug}`, `/blogs/${slug}/en`]),
    ...projects.filter((project) => project.category !== 'none')
      .map((project) => `/project/${project.id}`),
  ];
  const entries = paths.map((path) => `  <url><loc>${new URL(path, SITE_ORIGIN).href}</loc></url>`);

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries,
    '</urlset>',
    '',
  ].join('\n');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const projects = JSON.parse(readFileSync(new URL('../portfolio/src/projectData.json', import.meta.url), 'utf8'));
  const handbook = JSON.parse(readFileSync(new URL('../portfolio/src/data/handbook.json', import.meta.url), 'utf8'));
  const notes = JSON.parse(readFileSync(new URL('../portfolio/src/data/notes.json', import.meta.url), 'utf8'));
  writeFileSync(new URL('../portfolio/public/sitemap.xml', import.meta.url), buildSitemap(projects, handbook, notes));
}
