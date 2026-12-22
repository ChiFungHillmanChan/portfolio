import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

// The language switch and share button under a post's title (handbook posts and field notes).

// zh is the default edition and has no suffix in the address.
const LANGUAGES = [
  { code: 'zh', label: '繁體中文' },
  { code: 'en', label: 'English' },
];
export const htmlLang = (lang) => (lang === 'en' ? 'en' : 'zh-HK');

// Phones get a 44px-tall tap target; from sm up the controls keep their compact size.
const TAP = 'min-h-[44px] sm:min-h-0';

const LinkIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-4 w-4">
    <path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1" />
    <path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" />
  </svg>
);

// `to(code)` gives the address of the post in that language.
export const LanguageSwitch = ({ lang, to }) => (
  <span role="group" aria-label="Language" className="inline-flex overflow-hidden rounded-lg border border-gray-300 dark:border-gray-500">
    {LANGUAGES.map((option) => (
      <Link
        key={option.code}
        to={to(option.code)}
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
);

// Uses the phone's share sheet where there is one, otherwise copies the address.
export const CopyLinkButton = ({ path, title }) => {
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
