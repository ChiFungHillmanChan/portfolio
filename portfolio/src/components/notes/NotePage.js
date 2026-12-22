import React, { useEffect } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import notes from '../../data/notes.json';
import { IMAGE_CREDIT, notePath } from '../../data/notesMeta.mjs';
import AuthorBox from '../handbook/AuthorBox';
import { CopyLinkButton, LanguageSwitch, htmlLang } from '../handbook/PostControls';
import { formatNoteDate } from './noteDate';
import '../handbook/handbookArticle.css';

const MORE_NOTES = 3;

// The notes that follow this one in the list, starting again from the top after the last.
const notesAfter = (index) => [...notes.slice(index + 1), ...notes.slice(0, index)].slice(0, MORE_NOTES);

const NotePage = () => {
  const { pathname, search, hash } = useLocation();
  const slug = String(useParams().slug || '').toLowerCase();
  const index = notes.findIndex((note) => note.slug === slug);
  const lang = /\/en\/?$/i.test(pathname) ? 'en' : 'zh';
  const path = index === -1 ? null : notePath(slug, lang);

  useEffect(() => {
    if (path) window.scrollTo(0, 0);
  }, [path]);

  if (!path) return <Navigate to="/notes" replace />;
  if (pathname !== path) return <Navigate to={{ pathname: path, search, hash }} replace />;

  const note = notes[index];
  const entry = note[lang];
  const textLang = htmlLang(lang);

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-4 md:py-10">
      <article>
        <header className="mb-8">
          <Link to="/notes" className="inline-block mb-3 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:underline underline-offset-2">
            Field notes
          </Link>
          <h1 lang={textLang} className="mb-4 text-3xl md:text-4xl font-bold leading-tight text-gray-900 dark:text-white">
            {entry.title}
          </h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-gray-600 dark:text-gray-300">
            <time dateTime={note.date}>{formatNoteDate(note.date)}</time>
            <span>{`${entry.readingMinutes} min read`}</span>
            <LanguageSwitch lang={lang} to={(code) => notePath(slug, code)} />
            <CopyLinkButton path={path} title={entry.title} />
          </div>
        </header>

        {note.image && (
          <figure className="mb-8" lang={textLang}>
            <img src={note.image} alt={entry.imageAlt} width="1600" height="900" className="block w-full h-auto rounded-2xl bg-gray-200 dark:bg-gray-700" />
            <figcaption className="mt-2 text-sm text-gray-600 dark:text-gray-400">{IMAGE_CREDIT[lang]}</figcaption>
          </figure>
        )}

        <div
          className="handbook-article"
          lang={textLang}
          // Generated at export from the author's own Markdown; no reader input reaches it.
          dangerouslySetInnerHTML={{ __html: entry.html }}
        />
      </article>

      <AuthorBox line="AI software engineer in Hong Kong and the UK. I write these notes about my own work." />

      <nav aria-labelledby="more-notes" className="mt-10">
        <h2 id="more-notes" className="mb-3 text-lg font-bold text-gray-900 dark:text-white">More notes</h2>
        <ul className="grid gap-3">
          {notesAfter(index).map((other) => (
            <li key={other.slug}>
              <Link
                to={notePath(other.slug, lang)}
                lang={textLang}
                className="block rounded-xl border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 p-4 font-semibold text-gray-900 dark:text-white hover:border-gray-400 transition-colors"
              >
                {other[lang].title}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
};

export default NotePage;
