import React from 'react';
import { Link } from 'react-router-dom';
import notes from '../../data/notes.json';
import { notePath } from '../../data/notesMeta.mjs';
import { formatNoteDate } from './noteDate';

// Every field note, newest first (the order of notes.json). The card opens the Chinese original;
// the English title opens the English edition.
const NotesIndexPage = () => (
  <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-8 md:py-20">
    <header className="mb-8 md:mb-10">
      <h1 className="text-3xl md:text-5xl font-bold mb-4 dark:text-white">Field notes</h1>
      <p className="text-lg text-gray-600 dark:text-gray-300">
        Short posts on what I run into while building things and taking on projects. Written in Chinese, with an English edition of each.
      </p>
    </header>

    <ul className="grid gap-5">
      {notes.map((note) => (
        <li key={note.slug} className="rounded-2xl bg-white dark:bg-gray-700 shadow overflow-hidden sm:flex">
          {note.image && (
            <img src={note.image} alt="" loading="lazy" width="1600" height="900" className="block w-full aspect-video sm:w-56 sm:aspect-auto sm:h-auto shrink-0 object-cover bg-gray-200 dark:bg-gray-600" />
          )}
          <div className="p-6 min-w-0">
            <p className="mb-2 text-sm text-gray-500 dark:text-gray-400">
              {formatNoteDate(note.date)} · {note.zh.readingMinutes} min read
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

export default NotesIndexPage;
