import fs from 'fs';
import path from 'path';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import notes from '../../data/notes.json';
import NotesIndexPage from './NotesIndexPage';
import { IMAGE_CREDIT } from '../../data/notesMeta.mjs';
import NotePage from './NotePage';

const Address = () => <output data-testid="address">{useLocation().pathname}</output>;

const open = (address) => render(
  <MemoryRouter initialEntries={[address]}>
    <Address />
    <Routes>
      <Route path="/notes" element={<NotesIndexPage />} />
      <Route path="/notes/:slug" element={<NotePage />} />
      <Route path="/notes/:slug/en" element={<NotePage />} />
    </Routes>
  </MemoryRouter>,
);
const address = () => screen.getByTestId('address').textContent;

beforeEach(() => { window.scrollTo = jest.fn(); });

test('the list links every note in both languages', () => {
  open('/notes');
  notes.forEach((note) => {
    expect(screen.getByRole('link', { name: note.zh.title })).toHaveAttribute('href', `/notes/${note.slug}`);
    expect(screen.getByRole('link', { name: `English: ${note.en.title}` })).toHaveAttribute('href', `/notes/${note.slug}/en`);
  });
});

test('a note shows its text and switches language', async () => {
  const note = notes[0];
  open(`/notes/${note.slug}`);
  expect(screen.getByRole('heading', { level: 1, name: note.zh.title })).toHaveAttribute('lang', 'zh-HK');
  expect(document.querySelector('.handbook-article h2')).toBeInTheDocument();

  await userEvent.click(within(screen.getByRole('group', { name: 'Language' })).getByRole('link', { name: 'English' }));
  expect(address()).toBe(`/notes/${note.slug}/en`);
  expect(screen.getByRole('heading', { level: 1, name: note.en.title })).toHaveAttribute('lang', 'en');
});

test('every note shows its picture, described and labelled as AI-generated', () => {
  notes.forEach((note) => ['zh', 'en'].forEach((lang) => {
    const { unmount } = open(`/notes/${note.slug}${lang === 'en' ? '/en' : ''}`);
    expect(screen.getByRole('img', { name: note[lang].imageAlt })).toHaveAttribute('src', note.image);
    expect(screen.getByText(IMAGE_CREDIT[lang])).toBeInTheDocument();
    expect(fs.existsSync(path.join(process.cwd(), 'public', note.image))).toBe(true);
    unmount();
  }));
});

test('the last note still suggests others, never itself', () => {
  const last = notes[notes.length - 1];
  open(`/notes/${last.slug}/en`);
  const links = within(screen.getByRole('navigation', { name: 'More notes' })).getAllByRole('link');
  expect(links).toHaveLength(3);
  expect(links.map((link) => link.getAttribute('href'))).not.toContain(`/notes/${last.slug}/en`);
});

test('an unknown note goes to the list', () => {
  open('/notes/no-such-note');
  expect(address()).toBe('/notes');
});

test('an address with capitals or a trailing slash is corrected', () => {
  open(`/notes/${notes[0].slug.toUpperCase()}/en/`);
  expect(address()).toBe(`/notes/${notes[0].slug}/en`);
});

test('unpublished notes and author remarks are not in the public data', () => {
  notes.forEach((note) => expect(Object.keys(note).sort()).toEqual(['date', 'en', 'image', 'slug', 'zh']));
  expect(JSON.stringify(notes)).not.toContain('【');
});
