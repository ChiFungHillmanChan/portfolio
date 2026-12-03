import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import handbooks from '../data/handbooks';
import { findPost, paymentReference, postPath } from '../data/handbookPosts';
import {
  markSupported, readLanguage, rememberLanguage, takeReturnPath,
} from '../handbookSupport';
import SupportBox from './handbook/SupportBox';

const partNumber = (part) => String(part.number).padStart(2, '0');

// The two languages every post is written in. The page's own words stay English either way;
// the choice changes the part titles, intros, topic titles and which edition each link opens.
// `code` is what is remembered and used for lang attributes; `post` is the edition in the address.
const LANGUAGES = [
  { code: 'zh-HK', post: 'zh', label: '繁體中文' },
  { code: 'en', post: 'en', label: 'English' },
];

// The post a reader left for checkout, as a way back from the thank-you dialog: only a post this
// handbook has, in the edition they were reading. Anything else gives no way back.
const returnPost = (book, slug, path) => {
  if (!path) return null;
  const [postSlug, edition, ...extra] = path.slice(`/handbook/${slug}/`.length).split('/');
  if (extra.length > 0 || (edition !== undefined && edition !== 'en')) return null;
  const post = findPost(book, postSlug);
  if (!post) return null;
  const lang = edition === 'en' ? 'en' : 'zh';
  return { path: postPath(slug, post.slug, lang), title: post[lang].title, lang: lang === 'en' ? 'en' : 'zh-HK' };
};

const primaryAction = 'inline-flex items-center justify-center rounded-lg px-5 py-2.5 text-center font-semibold text-white bg-gray-800 hover:bg-gray-900 dark:text-gray-900 dark:bg-white dark:hover:bg-gray-200 transition-colors';
const quietAction = 'mt-3 block w-full text-center text-sm text-gray-600 dark:text-gray-300 hover:underline';

const Modal = ({ titleId, onClose, children }) => {
  const dialogRef = useRef(null);

  useEffect(() => {
    const opener = document.activeElement;
    dialogRef.current?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      opener?.focus?.();
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="w-full max-w-md rounded-2xl bg-white dark:bg-gray-800 shadow-2xl p-6 md:p-8 outline-none"
      >
        {children}
      </div>
    </div>
  );
};

// Shown on the way back from checkout, with a way back to the post the reader came from.
const ThanksDialog = ({ back, onClose }) => (
  <Modal titleId="thanks-dialog-title" onClose={onClose}>
    <h2 id="thanks-dialog-title" className="text-xl font-semibold mb-2 dark:text-white">
      Thank you for your support
    </h2>
    <p className="text-gray-600 dark:text-gray-300 mb-6">
      Thank you so much. It means a lot, and I will keep doing my best to improve this handbook
      and help you learn more.
    </p>
    {back ? (
      <Link to={back.path} className={`${primaryAction} w-full`}>
        <span>Back to <span lang={back.lang}>{back.title}</span></span>
      </Link>
    ) : (
      // Most likely an older Payment Link from before the handbook moved onto the site.
      <p className="text-gray-600 dark:text-gray-300 -mt-3 mb-6">
        The handbook is now read on this site: every topic is listed below.
      </p>
    )}
    <button type="button" onClick={onClose} className={back ? quietAction : `${primaryAction} w-full`}>
      Close
    </button>
  </Modal>
);

const HandbookPage = () => {
  const { slug } = useParams();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const [thanks, setThanks] = useState(null);
  const closeThanks = useCallback(() => setThanks(null), []);
  // Changes once the reader is thanked, so the support box is drawn again and says thank you.
  const [thanked, setThanked] = useState(false);
  const handledReturn = useRef(false);
  const handledCancel = useRef(false);
  const [expanded, setExpanded] = useState(() => new Set());
  const toggle = (number) => setExpanded((current) => {
    const next = new Set(current);
    if (!next.delete(number)) next.add(number);
    return next;
  });
  const handbook = handbooks.find((entry) => entry.slug === slug);
  const [language, setLanguage] = useState(() => (readLanguage(slug) === 'en' ? 'en' : 'zh-HK'));
  const chooseLanguage = (code) => {
    setLanguage(code);
    rememberLanguage(slug, code);
  };
  // Stripe sends a supporter back here with ?thanks=1 once the payment has gone through, and
  // with ?back=1 when they leave checkout without paying.
  const query = new URLSearchParams(search);
  const returned = query.get('thanks') === '1';
  const cancelled = query.get('back') === '1';

  useEffect(() => {
    if (!returned) {
      handledReturn.current = false;
      return;
    }
    // In development StrictMode runs this twice; the return path is forgotten once read, so only
    // the first run may read it.
    if (handledReturn.current || !handbook) return;
    handledReturn.current = true;
    markSupported(slug);
    setThanked(true);
    setThanks({ back: returnPost(handbook.book, slug, takeReturnPath(slug)) });
    // Drop ?thanks=1 so a reload or a shared link does not thank again.
    navigate(pathname, { replace: true });
  }, [returned, handbook, slug, pathname, navigate]);

  // A reader who left checkout goes straight back to the post they were reading, when it is a
  // post this handbook has; otherwise they stay here and the ?back=1 is dropped.
  useEffect(() => {
    if (!cancelled) {
      handledCancel.current = false;
      return;
    }
    // As above: under StrictMode only the first run may read (and forget) the return path.
    if (handledCancel.current || !handbook) return;
    handledCancel.current = true;
    const back = returnPost(handbook.book, slug, takeReturnPath(slug));
    navigate(back ? back.path : pathname, { replace: true });
  }, [cancelled, handbook, slug, pathname, navigate]);

  if (!handbook) return <Navigate to="/handbook" replace />;

  const { book, titleLines, lang, summary, goal, access } = handbook;
  const edition = LANGUAGES.find((entry) => entry.code === language).post;
  const checkedDate = new Date(`${book.checked}T00:00:00Z`)
    .toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

  const stats = [
    [book.stats.parts, 'parts'],
    [book.stats.topics, 'topics'],
    [book.stats.diagrams, 'diagrams'],
    [book.stats.questions, 'interview Q&As', 'Q&As'],
  ];
  const availability = `${book.stats.topics} topics in ${book.stats.parts} parts, free to read.`;
  const startClass = 'inline-flex shrink-0 items-center justify-center rounded-lg px-3 md:px-5 py-2 text-sm md:text-base font-semibold text-white bg-gray-800 hover:bg-gray-900 dark:text-gray-900 dark:bg-white dark:hover:bg-gray-200 transition-colors';

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 md:py-20">
      <p className="mb-3 md:mb-6 text-sm">
        <Link to="/handbook" className="text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white">← All handbooks</Link>
      </p>

      {/* Kept short on a phone so the contents start on the first screen. */}
      <header className="md:text-center mb-4 md:mb-10">
        <p className="text-xs md:text-sm font-semibold tracking-widest uppercase text-gray-500 dark:text-gray-400 mb-1 md:mb-3">
          {access === 'free' ? 'Free handbook' : 'Handbook'}
        </p>
        <h1 lang={lang} className="text-2xl md:text-5xl font-bold mb-2 md:mb-5 dark:text-white">
          {titleLines.map((line) => <span key={line} className="inline-block">{line}</span>)}
        </h1>
        <p lang={lang} style={{ textWrap: 'balance' }} className="text-base md:text-2xl text-gray-800 dark:text-gray-100">
          <span className="font-semibold">{goal.label}</span>：{goal.lead}
        </p>
        <p lang={lang} className="hidden md:block mt-3 text-lg text-gray-600 dark:text-gray-300">{goal.text}</p>
      </header>

      <dl className="grid grid-cols-4 gap-2 md:gap-4 mb-3 md:mb-4">
        {stats.map(([value, label, shortLabel]) => (
          <div key={label} className="rounded-lg md:rounded-xl bg-white dark:bg-gray-700 shadow px-1 py-2 md:p-4 text-center">
            <dd className="text-lg md:text-3xl font-bold dark:text-white">{value}</dd>
            <dt className="text-xs md:text-sm text-gray-600 dark:text-gray-300">
              <span className="md:hidden">{shortLabel || label}</span>
              <span className="hidden md:inline">{label}</span>
            </dt>
          </div>
        ))}
      </dl>
      <p className="md:text-center text-sm md:text-base text-gray-600 dark:text-gray-300 mb-4 md:mb-6">{availability}</p>

      <div className="flex flex-wrap items-center md:justify-center gap-3 md:gap-6 mb-8 md:mb-12">
        <Link to={postPath(slug, book.preface.slug, edition)} className={primaryAction}>
          Read the preface
        </Link>
        <div className="flex items-center gap-2 md:gap-3">
          <span id="handbook-language-label" className="text-sm text-gray-600 dark:text-gray-300">Language</span>
          <div role="radiogroup" aria-labelledby="handbook-language-label" className="inline-flex rounded-lg border border-gray-300 dark:border-gray-500 overflow-hidden">
            {LANGUAGES.map((entry) => (
              <button
                key={entry.code}
                type="button"
                role="radio"
                lang={entry.code}
                aria-checked={language === entry.code}
                onClick={() => chooseLanguage(entry.code)}
                className={`min-h-[44px] sm:min-h-0 px-3 md:px-4 py-2 sm:py-1.5 text-sm font-semibold transition-colors ${language === entry.code
                  ? 'bg-gray-800 text-white dark:bg-white dark:text-gray-900'
                  : 'text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'}`}
              >
                {entry.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <section aria-labelledby="handbook-contents" className="mb-8 md:mb-10">
        <h2 id="handbook-contents" className="text-xl md:text-2xl font-semibold mb-1 md:mb-2 dark:text-white">Contents</h2>
        <p className="text-sm md:text-base text-gray-600 dark:text-gray-300 mb-3 md:mb-4">
          Every part and the topics it covers. Select a topic to read it.
        </p>
        <ol className="space-y-3 md:space-y-4">
          {book.parts.map((part) => {
            const title = part[edition].title;
            const open = expanded.has(part.number);
            const detailsId = `part-${part.number}-details`;
            const minutes = part.topics.reduce((total, topic) => total + topic[edition].readingMinutes, 0);
            return (
              <li key={part.number} data-part={part.number} className="rounded-xl md:rounded-2xl shadow p-4 md:p-6 bg-white dark:bg-gray-700">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-base md:text-lg font-semibold leading-snug dark:text-white">
                      <span className="font-mono text-sm text-gray-500 dark:text-gray-400 mr-2 md:mr-3">{partNumber(part)}</span>
                      <span lang={language}>{title}</span>
                    </h3>
                    <p className="text-xs md:text-sm text-gray-600 dark:text-gray-300">
                      {part.topics.length} topics · {minutes} min
                    </p>
                  </div>
                  <Link
                    to={postPath(slug, part.topics[0].slug, edition)}
                    className={startClass}
                    aria-label={`Start reading Part ${partNumber(part)}: ${title}`}
                  >
                    Start reading
                  </Link>
                </div>

                {/* On a phone the topics are tucked away until asked for; on wider screens they always show. */}
                <button
                  type="button"
                  onClick={() => toggle(part.number)}
                  aria-expanded={open}
                  aria-controls={detailsId}
                  className="md:hidden mt-2 text-sm text-gray-600 dark:text-gray-300 underline underline-offset-2"
                >
                  {open ? 'Hide topics' : `What is inside (${part.topics.length} topics)`}
                </button>
                <div id={detailsId} className={`${open ? 'block' : 'hidden'} md:block mt-3`}>
                  <p lang={language} className="text-sm mb-3 text-gray-700 dark:text-gray-200">
                    {part[edition].intro}
                  </p>
                  <ul aria-label={`Topics in Part ${partNumber(part)}`} className="grid md:grid-cols-2 gap-x-6 gap-y-1 text-sm">
                    {part.topics.map((topic) => (
                      <li key={topic.slug}>
                        <Link
                          to={postPath(slug, topic.slug, edition)}
                          className="flex gap-2 rounded-md -mx-2 px-2 py-1 text-gray-700 dark:text-gray-200 hover:bg-gray-100 hover:text-gray-900 dark:hover:bg-gray-600 dark:hover:text-white transition-colors"
                        >
                          <span className="shrink-0 font-mono text-xs leading-5 text-gray-400">{topic.number}</span>
                          <span lang={language} className="flex-1 min-w-0">{topic[edition].title}</span>
                          <span className="shrink-0 text-xs leading-5 text-gray-400">{topic[edition].readingMinutes} min</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      <section aria-labelledby="handbook-about" className="text-gray-700 dark:text-gray-200">
        <h2 id="handbook-about" className="text-xl md:text-2xl font-semibold mb-3 dark:text-white">About this handbook</h2>
        <p lang={lang} className="md:hidden mb-3">{goal.text}</p>
        <p className="mb-3">{summary}</p>
        <p className="mb-2">Each topic gives you:</p>
        <ul className="list-disc pl-6 space-y-2">
          <li>The concept, a diagram, the key points and how the industry actually uses it.</li>
          <li>Common mistakes, with what goes wrong and what to do instead.</li>
          <li>Interview questions, each with a short answer and an in-depth one.</li>
        </ul>
        <p className="mt-4 text-sm text-gray-600 dark:text-gray-300">
          Model names, prices and regulation dates were last checked on {checkedDate}. They change quickly, so confirm them against official documentation before relying on them.
        </p>
      </section>

      <SupportBox
        key={thanked ? 'thanked' : 'asking'}
        handbookSlug={slug}
        reference={paymentReference(slug, null, edition)}
        returnPath={`/handbook/${slug}`}
      />

      {thanks && <ThanksDialog back={thanks.back} onClose={closeThanks} />}
    </div>
  );
};

export default HandbookPage;
