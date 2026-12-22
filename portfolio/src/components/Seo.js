import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import projectData from '../projectData.json';

// Posts whose title and description load on demand, so their contents stay out of the main bundle
// (the room imports this module). The handbook pattern is the one in handbookSeo.js.
const POST_SOURCES = [
  {
    pattern: /^\/handbook\/[^/]+\/[^/]+(\/en)?$/i,
    index: '/handbook',
    load: () => import('./handbookSeo').then(({ seoForHandbookPath }) => seoForHandbookPath),
  },
  {
    pattern: /^\/notes\/[^/]+(\/en)?$/i,
    index: '/notes',
    load: () => import('./notesSeo').then(({ seoForNotePath }) => seoForNotePath),
  },
];

// The title and description of a handbook post or field note. Until they arrive (one chunk the
// post page has usually loaded already) the metadata of that section's index page stands in.
function usePostMetadata(path) {
  const source = POST_SOURCES.find(({ pattern }) => pattern.test(path));
  const [loaded, setLoaded] = useState(null);

  useEffect(() => {
    if (!source) return undefined;
    let current = true;
    source.load()
      .then((seoForPath) => {
        if (current) setLoaded({ path, metadata: seoForPath(path) });
      })
      .catch(() => {
        // The chunk could not load: keep the stand-in metadata.
      });
    return () => { current = false; };
  }, [path, source]);

  if (!source) return null;
  return loaded && loaded.path === path && loaded.metadata ? loaded.metadata : PAGE_METADATA[source.index];
}

const SITE_URL = 'https://hillmanchan.com';
const DEFAULT_IMAGE = `${SITE_URL}/port_logo.png`;
const HOME_DESCRIPTION = 'Hillman Chan is a software engineer specialising in AI and 3D browser games. He founded JARVIS AI and delivered 5+ client projects worth over HK$500,000.';

const PAGE_METADATA = {
  '/': {
    title: 'Hillman Chan | Software Engineer',
    description: HOME_DESCRIPTION,
  },
  '/room': {
    title: 'Welcome to my house | Hillman Chan',
    description: 'Explore Hillman Chan’s interactive room, software engineering experience, projects, and games. A readable standard portfolio is also available.',
  },
  '/portfolio': {
    title: 'Portfolio | Hillman Chan',
    description: HOME_DESCRIPTION,
  },
  '/about': {
    title: 'About | Hillman Chan',
    description: 'Meet Hillman Chan, founder of JARVIS AI and software engineer at Evoke AI Lab. Explore his work in education, client software and 3D browser games.',
  },
  '/projects': {
    title: 'Projects | Hillman Chan',
    description: 'Explore software engineering projects by Hillman Chan across AI, full-stack applications, websites, and games.',
  },
  '/handbook': {
    title: 'Handbooks | Hillman Chan',
    description: 'Study guides by Hillman Chan to read online, starting with the free AI 軟件工程師完整學習手冊.',
  },
  // scripts/prerender-handbook.mjs (postbuild) parses this entry for the static handbook home
  // page: keep it as a single-quoted title, then a single-quoted description.
  '/handbook/ai-engineer': {
    title: 'AI Engineer Handbook (free) | Hillman Chan',
    description: 'The AI 軟件工程師完整學習手冊, a free handbook in Traditional Chinese and English on software fundamentals, LLMs, RAG, agents, AI ops and evaluation, safety, ML fundamentals, building projects and interviews, with project ideas and an appendix. Read it online, one topic at a time.',
  },
  // Parsed by scripts/prerender-handbook.mjs as well: same single-quoted form.
  '/notes': {
    title: 'Field notes | Hillman Chan',
    description: 'Short posts by Hillman Chan, in Traditional Chinese and English, on AI income, client projects, interviews, 3D and Cantonese voices.',
  },
  '/contact': {
    title: 'Contact | Hillman Chan',
    description: 'Contact Hillman Chan about software engineering opportunities, projects, and collaboration.',
  },
  '/my-offer': {
    title: 'My Offer | Hillman Chan',
    description: 'Explore ways to work with Hillman Chan on software development and learning.',
  },
  '/my-offer/coffee': {
    title: 'Buy Coffee | Hillman Chan',
    description: 'Support the work of software engineer Hillman Chan.',
  },
  '/my-offer/coaching': {
    title: 'Coaching | Hillman Chan',
    description: 'Learn about programming coaching from Hillman Chan.',
  },
  '/my-offer/services': {
    title: 'Services | Hillman Chan',
    description: 'Learn about software development services offered by Hillman Chan.',
  },
};

function setHeadElement(selector, create, attribute, value, restore) {
  const existing = document.head.querySelector(selector);
  const element = existing || create();
  const previous = existing?.getAttribute(attribute);
  if (!existing) document.head.appendChild(element);
  element.setAttribute(attribute, value);
  restore.push(() => {
    if (!existing) element.remove();
    else if (previous === null) element.removeAttribute(attribute);
    else element.setAttribute(attribute, previous);
  });
}

function setMeta(attribute, name, content, restore) {
  setHeadElement(
    `meta[${attribute}="${name}"]`,
    () => {
      const element = document.createElement('meta');
      element.setAttribute(attribute, name);
      return element;
    },
    'content',
    content,
    restore
  );
}

function Seo() {
  const { pathname } = useLocation();
  const path = pathname.replace(/\/+$/, '') || '/';
  const projectMatch = path.match(/^\/project\/([^/]+)$/);
  const project = projectMatch && projectData.find(({ id }) => String(id) === projectMatch[1]);
  const missingProject = Boolean(projectMatch && !project);
  const post = usePostMetadata(path);
  const noindex = missingProject || project?.category === 'none' || path === '/my-offer';
  const metadata = project
    ? { title: `${project.title} | Hillman Chan`, description: project.shortDescription }
    : missingProject
      ? { title: 'Project Not Found | Hillman Chan', description: 'This project could not be found.' }
      : post || PAGE_METADATA[path] || PAGE_METADATA['/'];

  useEffect(() => {
    const previousTitle = document.title;
    const restore = [];
    const url = `${SITE_URL}${path}`;
    const image = metadata.image ? `${SITE_URL}${metadata.image}` : DEFAULT_IMAGE;

    document.title = metadata.title;
    setMeta('name', 'description', metadata.description, restore);
    setMeta('property', 'og:title', metadata.title, restore);
    setMeta('property', 'og:description', metadata.description, restore);
    setMeta('property', 'og:type', 'website', restore);
    setMeta('property', 'og:url', url, restore);
    setMeta('property', 'og:image', image, restore);
    setMeta('name', 'twitter:card', metadata.image ? 'summary_large_image' : 'summary', restore);
    setMeta('name', 'twitter:title', metadata.title, restore);
    setMeta('name', 'twitter:description', metadata.description, restore);
    setMeta('name', 'twitter:image', image, restore);
    setHeadElement(
      'link[rel="canonical"]',
      () => {
        const element = document.createElement('link');
        element.rel = 'canonical';
        return element;
      },
      'href',
      url,
      restore
    );
    if (noindex) setMeta('name', 'robots', 'noindex', restore);

    return () => {
      document.title = previousTitle;
      restore.reverse().forEach((undo) => undo());
    };
  }, [path, metadata.title, metadata.description, metadata.image, noindex]);

  return null;
}

export default Seo;
