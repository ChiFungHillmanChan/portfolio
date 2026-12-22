import fs from 'fs';
import path from 'path';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import notes from '../../data/notes.json';
import NotesIndexPage from './NotesIndexPage';
import { IMAGE_CREDIT, TOPICS } from '../../data/notesMeta.mjs';
import NotePage from './NotePage';

const Address = () => <output data-testid="address">{useLocation().pathname}</output>;

const open = (address) => render(
  <MemoryRouter initialEntries={[address]}>
    <Address />
    <Routes>
      <Route path="/blogs" element={<NotesIndexPage />} />
      <Route path="/blogs/:slug" element={<NotePage />} />
      <Route path="/blogs/:slug/en" element={<NotePage />} />
    </Routes>
  </MemoryRouter>,
);
const address = () => screen.getByTestId('address').textContent;

beforeEach(() => { window.scrollTo = jest.fn(); });

test('the list links every note in both languages', () => {
  open('/blogs');
  notes.forEach((note) => {
    expect(screen.getByRole('link', { name: note.zh.title })).toHaveAttribute('href', `/blogs/${note.slug}`);
    expect(screen.getByRole('link', { name: `English: ${note.en.title}` })).toHaveAttribute('href', `/blogs/${note.slug}/en`);
  });
});

test('every post has at least one known topic', () => {
  notes.forEach((note) => {
    expect(note.topics.length).toBeGreaterThan(0);
    note.topics.forEach((topic) => expect(Object.keys(TOPICS)).toContain(topic));
  });
});

test('a topic button filters the list, and All brings every post back', async () => {
  open('/blogs');
  const filters = within(screen.getByRole('group', { name: 'Filter by topic' }));
  const cards = () => screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);
  const career = notes.filter((note) => note.topics.includes('career'));
  expect(career.length).toBeGreaterThan(0);
  expect(career.length).toBeLessThan(notes.length);

  await userEvent.click(filters.getByRole('button', { name: `Career ${career.length}` }));
  await waitFor(() => expect(cards()).toEqual(career.map((note) => note.zh.title)));
  expect(filters.getByRole('button', { name: /^Career/ })).toHaveAttribute('aria-pressed', 'true');
  expect(filters.getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByText(`Showing ${career.length} of ${notes.length} posts`)).toHaveAttribute('role', 'status');

  await userEvent.click(filters.getByRole('button', { name: /^All/ }));
  await waitFor(() => expect(cards()).toHaveLength(notes.length));
});

test('a filter in the address is applied, and an unknown one shows everything', () => {
  const { unmount } = open('/blogs?topic=freelance');
  expect(screen.getByRole('button', { name: /^Freelancing/ })).toHaveAttribute('aria-pressed', 'true');
  unmount();
  open('/blogs?topic=nope');
  expect(screen.getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(notes.length);
});

test('a note shows its text and switches language', async () => {
  const note = notes[0];
  open(`/blogs/${note.slug}`);
  expect(screen.getByRole('heading', { level: 1, name: note.zh.title })).toHaveAttribute('lang', 'zh-HK');
  expect(document.querySelector('.handbook-article h2')).toBeInTheDocument();

  await userEvent.click(within(screen.getByRole('group', { name: 'Language' })).getByRole('link', { name: 'English' }));
  expect(address()).toBe(`/blogs/${note.slug}/en`);
  expect(screen.getByRole('heading', { level: 1, name: note.en.title })).toHaveAttribute('lang', 'en');
});

test('every note shows its picture, described and labelled as AI-generated', () => {
  notes.forEach((note) => ['zh', 'en'].forEach((lang) => {
    const { unmount } = open(`/blogs/${note.slug}${lang === 'en' ? '/en' : ''}`);
    expect(screen.getByRole('img', { name: note[lang].imageAlt })).toHaveAttribute('src', note.image);
    expect(screen.getByText(IMAGE_CREDIT[lang])).toBeInTheDocument();
    expect(fs.existsSync(path.join(process.cwd(), 'public', note.image))).toBe(true);
    unmount();
  }));
});

test('the last note still suggests others, never itself', () => {
  const last = notes[notes.length - 1];
  open(`/blogs/${last.slug}/en`);
  const links = within(screen.getByRole('navigation', { name: 'More posts' })).getAllByRole('link');
  expect(links).toHaveLength(3);
  expect(links.map((link) => link.getAttribute('href'))).not.toContain(`/blogs/${last.slug}/en`);
});

test('an unknown note goes to the list', () => {
  open('/blogs/no-such-post');
  expect(address()).toBe('/blogs');
});

test('an address with capitals or a trailing slash is corrected', () => {
  open(`/blogs/${notes[0].slug.toUpperCase()}/en/`);
  expect(address()).toBe(`/blogs/${notes[0].slug}/en`);
});

test('unpublished notes and author remarks are not in the public data', () => {
  notes.forEach((note) => expect(Object.keys(note).sort()).toEqual(['date', 'en', 'image', 'slug', 'topics', 'zh']));
  expect(JSON.stringify(notes)).not.toContain('【');
});
