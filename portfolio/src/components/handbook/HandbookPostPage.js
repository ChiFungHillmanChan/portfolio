import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import handbooks from '../../data/handbooks';
import {
  allPosts, findPost, fragmentUrl, neighbours, paymentReference, postPath,
} from '../../data/handbookPosts';
import { postHeading } from '../../data/handbookTitles.mjs';
import { rememberLanguage } from '../../handbookSupport';
import AuthorBox from './AuthorBox';
import SupportBox from './SupportBox';
import './handbookArticle.css';

// The diagrams were drawn with Noto Sans HK. A reader without it would see labels in another
// font, wider or narrower than the boxes drawn for them, so the page loads the same font.
const FONT_LINK_ID = 'handbook-noto-sans-hk';
const FONT_URL = 'https://fonts.googleapis.com/css2?family=Noto+Sans+HK:wght@400;500;700&display=swap';
const loadDiagramFont = () => {
  if (document.getElementById(FONT_LINK_ID)) return;
  const link = document.createElement('link');
  link.id = FONT_LINK_ID;
  link.rel = 'stylesheet';
  link.href = FONT_URL;
  document.head.appendChild(link);
};

// zh is the default edition and has no suffix in the address.
const LANGUAGES = [
  { code: 'zh', label: '繁體中文' },
  { code: 'en', label: 'English' },
];
const NO_SECTIONS = [];
const htmlLang = (lang) => (lang === 'en' ? 'en' : 'zh-HK');

// A missing fragment is answered by the site's own index.html (CloudFront's fallback, status 200).
// It must never be injected into the article.
const looksLikeSitePage = (text) => /^\s*<!DOCTYPE/i.test(text) || text.includes('<div id="root"');

// Fetches a post fragment. Answers for an address the page has already left are ignored.
const useFragment = (url) => {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ url: null, status: 'loading', html: '' });

  useEffect(() => {
    if (!url) return undefined;
    let current = true;
    const controller = new AbortController();
    setState({ url, status: 'loading', html: '' });
    fetch(url, { signal: controller.signal })
      .then(async (response) => {
        const text = await response.text();
        if (!response.ok || looksLikeSitePage(text)) throw new Error('Not a handbook fragment');
        if (current) setState({ url, status: 'ready', html: text });
      })
      .catch(() => {
        if (current) setState({ url, status: 'error', html: '' });
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [url, attempt]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  // Until the effect above has started on a new address, the old state still describes the last one.
  return state.url === url ? { ...state, retry } : { status: 'loading', html: '', retry };
};

// A diagram drawn wide (a sequence diagram, say) shrinks with the column, and on a phone its labels
// would become too small to read. It keeps at least this width and scrolls inside its card instead.
const DIAGRAM_MIN_WIDTH = 520;
const keepDiagramsReadable = (root) => {
  root.querySelectorAll('figure.diagram svg').forEach((svg) => {
    const natural = parseFloat(svg.style.maxWidth) || svg.viewBox?.baseVal?.width || 0;
    if (natural > 0) svg.style.minWidth = `${Math.min(natural, DIAGRAM_MIN_WIDTH)}px`;
  });
};

// The section being read: the last heading that has reached the top third of the window.
// IntersectionObserver reports headings crossing that line; a jump that skips over the line
// entirely (a link, the End key) is caught by the scroll check. Without IntersectionObserver
// nothing is highlighted; the links still work.
const READING_LINE = 1 / 3;
const useSectionInView = (sections, ready) => {
  const [active, setActive] = useState(null);

  useEffect(() => {
    setActive(null);
    if (!ready || typeof window.IntersectionObserver !== 'function') return undefined;
    const headings = sections.map((section) => document.getElementById(section.id)).filter(Boolean);
    if (headings.length === 0) return undefined;

    const update = () => {
      const line = window.innerHeight * READING_LINE;
      const reached = headings.filter((heading) => heading.getBoundingClientRect().top <= line);
      setActive(reached.length > 0 ? reached[reached.length - 1].id : null);
    };
    let frame = null;
    const onScroll = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        update();
      });
    };
    const observer = new window.IntersectionObserver(update, {
      rootMargin: `0px 0px -${Math.round((1 - READING_LINE) * 100)}% 0px`,
    });
    headings.forEach((heading) => observer.observe(heading));
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', onScroll);
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [sections, ready]);

  return active;
};

const ChevronIcon = ({ direction = 'right', className = 'h-3.5 w-3.5' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <path d={direction === 'left' ? 'M15 18l-6-6 6-6' : 'M9 18l6-6-6-6'} />
  </svg>
);

const LinkIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-4 w-4">
    <path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1" />
    <path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" />
  </svg>
);

const partLabel = (part, lang) => `Part ${String(part.number).padStart(2, '0')} · ${part[lang].title}`;
// Phones get a 44px-tall tap target; from sm up the controls keep their compact size.
const TAP = 'min-h-[44px] sm:min-h-0';

// Uses the phone's share sheet where there is one, otherwise copies the address.
const CopyLinkButton = ({ path, title }) => {
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!note) return undefined;
    const timer = setTimeout(() => setNote(''), 2500);
    return () => clearTimeout(timer);
  }, [note]);

  const share = async () => {
    const url = `${window.location.origin}${path}`;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, url });
        return;
      } catch (error) {
        if (error && error.name === 'AbortError') return; // the reader closed the share sheet
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setNote('Link copied');
    } catch {
      setNote('The link could not be copied');
    }
  };

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={share}
        className={`${TAP} inline-flex items-center gap-1.5 rounded-lg border border-gray-300 dark:border-gray-500 px-3 py-2 sm:py-1 font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors`}
      >
        <LinkIcon />
        Copy link
      </button>
      <span role="status" aria-live="polite" className="text-xs text-gray-500 dark:text-gray-400">{note}</span>
    </span>
  );
};

// Every post grouped by Part, with the current one highlighted.
const BookContents = ({ book, handbookSlug, current, lang, label }) => {
  const posts = allPosts(book);
  const preface = posts.find((entry) => entry.part === 0);
  const linkClass = (active) => `flex gap-2 rounded-md px-2 py-1 leading-snug transition-colors ${active
    ? 'bg-gray-800 text-white font-semibold dark:bg-white dark:text-gray-900'
    : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 hover:text-gray-900 dark:hover:bg-gray-700 dark:hover:text-white'}`;
  const item = (entry) => (
    <li key={entry.slug}>
      <Link
        to={postPath(handbookSlug, entry.slug, lang)}
        aria-current={entry.slug === current ? 'page' : undefined}
        className={linkClass(entry.slug === current)}
      >
        {entry.part !== 0 && <span className="shrink-0 font-mono text-xs leading-5 opacity-70">{entry.number}</span>}
        <span lang={htmlLang(lang)}>{entry[lang].title}</span>
      </Link>
    </li>
  );

  return (
    <nav aria-label={label} className="text-sm">
      {preface && <ul className="mb-3">{item(preface)}</ul>}
      <ol className="space-y-4">
        {book.parts.map((part) => (
          <li key={part.number}>
            <p lang={htmlLang(lang)} className="px-2 mb-1 text-xs font-semibold text-gray-500 dark:text-gray-400">
              {partLabel(part, lang)}
            </p>
            <ol>{part.topics.map((topic) => item({ ...topic, part: part.number }))}</ol>
          </li>
        ))}
      </ol>
    </nav>
  );
};

const OnThisPage = ({ sections, active, lang, label }) => (
  <nav aria-label={label} className="text-sm">
    <ol className="border-l border-gray-200 dark:border-gray-600">
      {sections.map((section) => (
        <li key={section.id}>
          <a
            href={`#${section.id}`}
            lang={htmlLang(lang)}
            aria-current={section.id === active ? 'location' : undefined}
            className={`-ml-px block border-l-2 py-1 pl-3 transition-colors ${section.id === active
              ? 'border-gray-800 font-semibold text-gray-900 dark:border-white dark:text-white'
              : 'border-transparent text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white'}`}
          >
            {section.heading}
          </a>
        </li>
      ))}
    </ol>
  </nav>
);

// On a phone the two lists sit under the title as bars that open when tapped.
const Fold = ({ summary, children }) => (
  <details
    className="group rounded-xl bg-white dark:bg-gray-700 shadow"
    // Close it once a link inside is chosen, so the reader lands on the text, not the list.
    onClick={(event) => { if (event.target.closest('a')) event.currentTarget.open = false; }}
  >
    <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 font-semibold text-gray-800 dark:text-gray-100 [&::-webkit-details-marker]:hidden">
      {summary}
      <ChevronIcon className="h-4 w-4 transition-transform group-open:rotate-90" />
    </summary>
    <div className="max-h-[60vh] overflow-y-auto px-2 pb-3">{children}</div>
  </details>
);

const Skeleton = () => (
  <div aria-busy="true" aria-label="Loading the post" className="animate-pulse space-y-3 mt-2">
    {['w-1/4', 'w-full', 'w-11/12', 'w-full', 'w-2/3', 'w-1/4', 'w-full', 'w-5/6'].map((width, index) => (
      <div key={index} className={`h-4 rounded bg-gray-200 dark:bg-gray-700 ${width}`} />
    ))}
  </div>
);

const NeighbourCard = ({ post, direction, handbookSlug, lang }) => {
  if (!post) return <span className="hidden sm:block" />;
  const next = direction === 'next';
  return (
    <Link
      to={postPath(handbookSlug, post.slug, lang)}
      className={`block rounded-xl border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 p-4 hover:border-gray-400 dark:hover:border-gray-400 transition-colors ${next ? 'sm:text-right' : ''}`}
    >
      <span className={`flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400 ${next ? 'sm:justify-end' : ''}`}>
        {!next && <ChevronIcon direction="left" />}
        {next ? 'Next' : 'Previous'}
        {next && <ChevronIcon />}
      </span>
      <span lang={htmlLang(lang)} className="mt-1 block font-semibold text-gray-900 dark:text-white">
        {postHeading(post, lang)}
      </span>
    </Link>
  );
};

const HandbookPostPage = () => {
  const params = useParams();
  const { pathname, search, hash } = useLocation();
  const handbookSlug = String(params.slug || '').toLowerCase();
  const handbook = handbooks.find((entry) => entry.slug === handbookSlug);
  const book = handbook ? handbook.book : null;
  const post = book ? findPost(book, params.post) : null;
  const lang = /\/en\/?$/i.test(pathname) ? 'en' : 'zh';
  const path = post ? postPath(handbookSlug, post.slug, lang) : null;
  const entry = post ? post[lang] : null;
  const sections = entry ? entry.sections : NO_SECTIONS;
  const postSlug = post ? post.slug : null;

  const fragment = useFragment(post ? fragmentUrl(book, post, lang) : null);
  const ready = fragment.status === 'ready';
  const active = useSectionInView(sections, ready);
  const articleRef = useRef(null);
  const contentsRef = useRef(null);
  const hashRef = useRef(hash);
  hashRef.current = hash;

  useEffect(loadDiagramFont, []);

  useEffect(() => {
    if (postSlug) rememberLanguage(handbookSlug, lang === 'en' ? 'en' : 'zh-HK');
  }, [handbookSlug, postSlug, lang]);

  // A new post starts at the top, unless the address names a section (handled once it loads).
  useEffect(() => {
    if (path && !hashRef.current) window.scrollTo(0, 0);
  }, [path]);

  // Keep the highlighted post in view inside the desktop contents column.
  useEffect(() => {
    const box = contentsRef.current;
    const current = box && box.querySelector('[aria-current="page"]');
    if (current) box.scrollTop = Math.max(0, current.offsetTop - box.clientHeight / 3);
  }, [path]);

  useEffect(() => {
    if (ready && articleRef.current) keepDiagramsReadable(articleRef.current);
  }, [ready, fragment.html]);

  useEffect(() => {
    if (!ready || !hash || !articleRef.current) return;
    let id = hash.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      // Keep the address as written.
    }
    const target = document.getElementById(id);
    if (target && articleRef.current.contains(target)) target.scrollIntoView?.();
  }, [ready, fragment.html, hash]);

  if (!handbook) return <Navigate to="/handbook" replace />;
  if (!post) return <Navigate to={`/handbook/${handbookSlug}`} replace />;
  if (pathname !== path) return <Navigate to={{ pathname: path, search, hash }} replace />;

  const part = book.parts.find((candidate) => candidate.number === post.part) || null;
  const { previous, next } = neighbours(book, post.slug);
  const checkedDate = new Date(`${book.checked}T00:00:00Z`)
    .toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const textLang = htmlLang(lang);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 md:py-8 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)_10rem] xl:grid-cols-[15rem_minmax(0,1fr)_12rem] lg:gap-8 xl:gap-12">
      <aside className="hidden lg:block">
        <div className="sticky top-24">
          <p className="px-2 mb-2 text-sm font-semibold text-gray-900 dark:text-white">Book contents</p>
          <div ref={contentsRef} className="relative max-h-[calc(100vh-8rem)] overflow-y-auto pr-1">
            <BookContents book={book} handbookSlug={handbookSlug} current={post.slug} lang={lang} label="Book contents" />
          </div>
        </div>
      </aside>

      <div className="min-w-0">
        <article>
          <header className="mb-6">
            <nav aria-label="Breadcrumb" className="mb-3 text-sm text-gray-600 dark:text-gray-400">
              <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                <li>
                  <Link to={`/handbook/${handbookSlug}`} className="hover:text-gray-900 dark:hover:text-white hover:underline underline-offset-2">
                    {handbook.name}
                  </Link>
                </li>
                {part && (
                  <li className="flex items-center gap-1.5">
                    <ChevronIcon />
                    <span lang={textLang}>{partLabel(part, lang)}</span>
                  </li>
                )}
              </ol>
            </nav>
            <h1 className="mb-3 text-3xl md:text-4xl font-bold leading-tight text-gray-900 dark:text-white">
              {post.part !== 0 && (
                <>
                  <span className="block mb-1 font-mono text-base md:text-lg font-semibold text-gray-500 dark:text-gray-400">{post.number}</span>
                  {' '}
                </>
              )}
              <span lang={textLang}>{entry.title}</span>
            </h1>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-gray-600 dark:text-gray-300">
              <span>{`${entry.readingMinutes} min read`}</span>
              <span>{`Last checked ${checkedDate}`}</span>
              <span role="group" aria-label="Language" className="inline-flex overflow-hidden rounded-lg border border-gray-300 dark:border-gray-500">
                {LANGUAGES.map((option) => (
                  <Link
                    key={option.code}
                    // Section ids are the same in both editions, so the other language opens at
                    // the section being read.
                    to={{ pathname: postPath(handbookSlug, post.slug, option.code), hash: active ? `#${active}` : '' }}
                    lang={htmlLang(option.code)}
                    aria-current={option.code === lang ? 'page' : undefined}
                    className={`${TAP} inline-flex items-center px-3 py-2 sm:py-1 font-semibold transition-colors ${option.code === lang
                      ? 'bg-gray-800 text-white dark:bg-white dark:text-gray-900'
                      : 'text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'}`}
                  >
                    {option.label}
                  </Link>
                ))}
              </span>
              <CopyLinkButton path={path} title={postHeading(post, lang)} />
            </div>
          </header>

          <div className="lg:hidden mb-8 space-y-3">
            <Fold summary="Book contents">
              <BookContents book={book} handbookSlug={handbookSlug} current={post.slug} lang={lang} label="Book contents" />
            </Fold>
            {sections.length > 0 && (
              <Fold summary="On this page">
                <div className="px-2 pt-1">
                  <OnThisPage sections={sections} active={active} lang={lang} label="On this page" />
                </div>
              </Fold>
            )}
          </div>

          {fragment.status === 'loading' && <Skeleton />}
          {fragment.status === 'error' && (
            <div role="alert" className="rounded-xl border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 p-6">
              <p className="mb-4 text-gray-800 dark:text-gray-100">
                This post could not be loaded. Check your connection and try again.
              </p>
              <button
                type="button"
                onClick={fragment.retry}
                className="rounded-lg px-5 py-2 font-semibold text-white bg-gray-800 hover:bg-gray-900 dark:text-gray-900 dark:bg-white dark:hover:bg-gray-200 transition-colors"
              >
                Retry
              </button>
            </div>
          )}
          {ready && (
            <div
              ref={articleRef}
              className="handbook-article"
              lang={textLang}
              // Generated at export from the handbook's own Markdown; no reader input reaches it.
              dangerouslySetInnerHTML={{ __html: fragment.html }}
            />
          )}
        </article>

        {ready && (
          <>
            <AuthorBox />
            <SupportBox
              handbookSlug={handbookSlug}
              reference={paymentReference(handbookSlug, post, lang)}
              returnPath={path}
            />
          </>
        )}

        <nav aria-label="Previous and next posts" className="mt-8 grid gap-3 sm:grid-cols-2">
          <NeighbourCard post={previous} direction="previous" handbookSlug={handbookSlug} lang={lang} />
          <NeighbourCard post={next} direction="next" handbookSlug={handbookSlug} lang={lang} />
        </nav>
      </div>

      <aside className="hidden lg:block">
        {sections.length > 0 && (
          <div className="sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto">
            <p className="mb-2 text-sm font-semibold text-gray-900 dark:text-white">On this page</p>
            <OnThisPage sections={sections} active={active} lang={lang} label="On this page" />
          </div>
        )}
      </aside>
    </div>
  );
};

export default HandbookPostPage;
