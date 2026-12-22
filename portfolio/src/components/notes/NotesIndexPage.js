import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import notes from '../../data/notes.json';
import { TOPICS, notePath } from '../../data/notesMeta.mjs';
import { formatNoteDate } from './noteDate';

const withTopic = (topic) => notes.filter((note) => note.topics.includes(topic));

// Only topics that have a post.
const FILTERS = Object.keys(TOPICS).filter((topic) => withTopic(topic).length > 0);

const FilterButton = ({ label, count, active, onClick }) => (
  <button
    type="button"
    aria-pressed={active}
    onClick={onClick}
    className={`inline-flex items-center gap-2 min-h-[44px] sm:min-h-0 px-4 py-2 rounded-full border text-sm font-semibold transition-colors ${active
      ? 'border-gray-800 bg-gray-800 text-white dark:border-white dark:bg-white dark:text-gray-900'
      : 'border-gray-300 dark:border-gray-500 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'}`}
  >
    {label}{' '}
    <span className="font-normal tabular-nums">{count}</span>
  </button>
);

// Every blog post, newest first (the order of notes.json). The card opens the Chinese original;
// the English title opens the English edition. The chosen topic is in the address (?topic=ai), so a
// filtered list can be shared and is still there after going back from a post.
const NotesIndexPage = () => {
  const [params, setParams] = useSearchParams();
  const topic = FILTERS.includes(params.get('topic')) ? params.get('topic') : null;
  const shown = topic ? withTopic(topic) : notes;
  const choose = (next) => setParams(next ? { topic: next } : {}, { replace: true });

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-8 md:py-20">
      <header className="mb-6 md:mb-8">
        <h1 className="text-3xl md:text-5xl font-bold mb-4 dark:text-white">Blogs</h1>
        <p className="text-lg text-gray-600 dark:text-gray-300">
          Short posts on what I run into while building things and taking on projects. Written in Chinese, with an English edition of each.
        </p>
      </header>

      <div role="group" aria-label="Filter by topic" className="mb-6 md:mb-8 flex flex-wrap gap-2">
        <FilterButton label="All" count={notes.length} active={!topic} onClick={() => choose(null)} />
        {FILTERS.map((key) => (
          <FilterButton key={key} label={TOPICS[key]} count={withTopic(key).length} active={key === topic} onClick={() => choose(key)} />
        ))}
      </div>
      <p role="status" className="sr-only">{`Showing ${shown.length} of ${notes.length} posts`}</p>

      <ul className="grid gap-5">
        {shown.map((note) => (
          <li key={note.slug} className="rounded-2xl bg-white dark:bg-gray-700 shadow overflow-hidden sm:flex">
            {note.image && (
              <img src={note.image} alt="" loading="lazy" width="1600" height="900" className="block w-full aspect-video sm:w-56 sm:aspect-auto sm:h-auto shrink-0 object-cover bg-gray-200 dark:bg-gray-600" />
            )}
            <div className="p-6 min-w-0">
              <p className="mb-2 text-sm text-gray-500 dark:text-gray-400">
                {formatNoteDate(note.date)} · {note.zh.readingMinutes} min read · {note.topics.map((key) => TOPICS[key]).join(', ')}
              </p>
              <h2 className="text-xl md:text-2xl font-bold leading-snug text-gray-900 dark:text-white">
                <Link to={notePath(note.slug, 'zh')} lang="zh-HK" className="hover:text-blue-500 transition-colors">
                  {note.zh.title}
                </Link>
              </h2>
              <p lang="zh-HK" className="mt-2 text-gray-700 dark:text-gray-200">{note.zh.summary}</p>
              <p className="mt-3 text-sm">
                <Link to={notePath(note.slug, 'en')} className="font-medium text-blue-500 hover:underline underline-offset-2">
                  English: {note.en.title}
                </Link>
              </p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default NotesIndexPage;
