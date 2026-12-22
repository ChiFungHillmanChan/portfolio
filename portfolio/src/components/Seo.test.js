import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { readFileSync } from 'fs';
import path from 'path';
import Seo from './Seo';
import { seoForHandbookPath } from './handbookSeo';
import handbook from '../data/handbook';
import { findPost } from '../data/handbookPosts';
import notes from '../data/notes.json';
import { seoForNotePath } from './notesSeo';

function Navigate() {
  const navigate = useNavigate();
  return (
    <>
      <button onClick={() => navigate('/projects?category=fullstack')}>Projects</button>
      <button onClick={() => navigate('/project/17?ref=home')}>Project detail</button>
      <button onClick={() => navigate('/project/99999')}>Missing project</button>
    </>
  );
}

const meta = (selector) => document.head.querySelector(selector)?.getAttribute('content');

test('updates portfolio route metadata and canonical URL without query parameters', async () => {
  render(<MemoryRouter initialEntries={['/']}><Seo /><Navigate /></MemoryRouter>);

  expect(document.title).toBe('Hillman Chan | Software Engineer');
  expect(meta('meta[name="description"]')).toContain('5+ client projects');
  expect(meta('meta[name="description"]')).toContain('HK$500,000');
  expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute('href', 'https://hillmanchan.com/');
  expect(meta('meta[property="og:url"]')).toBe('https://hillmanchan.com/');
  expect(meta('meta[name="twitter:card"]')).toBe('summary');

  await userEvent.click(screen.getByRole('button', { name: 'Projects' }));
  expect(document.title).toBe('Projects | Hillman Chan');
  expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute('href', 'https://hillmanchan.com/projects');
  expect(meta('meta[property="og:title"]')).toBe('Projects | Hillman Chan');
});

test('uses project details and clears noindex when navigating away from a missing project', async () => {
  render(<MemoryRouter initialEntries={['/project/99999']}><Seo /><Navigate /></MemoryRouter>);

  expect(meta('meta[name="robots"]')).toBe('noindex');
  await userEvent.click(screen.getByRole('button', { name: 'Project detail' }));
  expect(document.title).toBe('JARVIS AI | Hillman Chan');
  expect(meta('meta[name="description"]')).toContain('AI automation startup');
  expect(meta('meta[property="og:description"]')).toContain('AI automation startup');
  expect(meta('meta[name="twitter:description"]')).toContain('AI automation startup');
  expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute('href', 'https://hillmanchan.com/project/17');
  expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
});

test('restores prior head metadata when the portfolio layout unmounts', () => {
  const previousTitle = document.title;
  const existingDescription = document.createElement('meta');
  existingDescription.name = 'description';
  existingDescription.content = 'Original shell description';
  document.head.appendChild(existingDescription);

  const { unmount } = render(<MemoryRouter><Seo /></MemoryRouter>);
  expect(existingDescription.content).toContain('software engineer specialising in AI');
  unmount();

  expect(document.title).toBe(previousTitle);
  expect(existingDescription.content).toBe('Original shell description');
  expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
  expect(document.head.querySelector('meta[property="og:url"]')).toBeNull();
  existingDescription.remove();
});

test('keeps the coming-soon placeholder out of search results', () => {
  render(<MemoryRouter initialEntries={['/project/12']}><Seo /></MemoryRouter>);

  expect(meta('meta[name="robots"]')).toBe('noindex');
});

test('static first-paint metadata matches the current headline', () => {
  const html = readFileSync(path.join(__dirname, '../../public/index.html'), 'utf8');

  expect(html).not.toMatch(/junior/i);
  expect(html).toContain('<title>Hillman Chan | Software Engineer</title>');
  expect(html).toContain('HK$500,000');
});

test('handbook posts get their own title and summary', () => {
  const post = findPost(handbook, 'function-calling-and-tool-use');

  expect(seoForHandbookPath('/handbook/ai-engineer/function-calling-and-tool-use/en')).toEqual({
    title: '3.1 Function Calling and Tool Use | AI Engineer Handbook',
    description: post.en.summary,
  });
  expect(seoForHandbookPath('/handbook/ai-engineer/function-calling-and-tool-use')).toEqual({
    title: `3.1 ${post.zh.title} | AI Engineer Handbook`,
    description: post.zh.summary,
  });
  expect(seoForHandbookPath('/handbook/ai-engineer/preface/en').title).toBe('Preface and Guide | AI Engineer Handbook');
  expect(seoForHandbookPath('/handbook/ai-engineer/nope')).toBeNull();
  expect(seoForHandbookPath('/handbook/ai-engineer')).toBeNull();
  expect(seoForHandbookPath('/about')).toBeNull();
});

test('a handbook post address sets the post metadata in the page head', async () => {
  const post = findPost(handbook, 'function-calling-and-tool-use');
  render(<MemoryRouter initialEntries={['/handbook/ai-engineer/function-calling-and-tool-use/en']}><Seo /></MemoryRouter>);

  await waitFor(() => expect(document.title).toBe('3.1 Function Calling and Tool Use | AI Engineer Handbook'));
  expect(meta('meta[name="description"]')).toBe(post.en.summary);
  expect(document.head.querySelector('link[rel="canonical"]'))
    .toHaveAttribute('href', 'https://hillmanchan.com/handbook/ai-engineer/function-calling-and-tool-use/en');
});

test('field notes get their own title and summary', async () => {
  const note = notes[0];
  expect(seoForNotePath(`/notes/${note.slug}`)).toEqual({ title: `${note.zh.title} | Hillman Chan`, description: note.zh.summary, image: note.image });
  expect(seoForNotePath('/notes/nope')).toBeNull();
  expect(seoForNotePath('/notes')).toBeNull();

  render(<MemoryRouter initialEntries={[`/notes/${note.slug}/en`]}><Seo /></MemoryRouter>);
  expect(document.title).toBe('Field notes | Hillman Chan');
  await waitFor(() => expect(document.title).toBe(`${note.en.title} | Hillman Chan`));
  expect(meta('meta[name="description"]')).toBe(note.en.summary);
  expect(meta('meta[property="og:image"]')).toBe(`https://hillmanchan.com${note.image}`);
  expect(meta('meta[name="twitter:card"]')).toBe('summary_large_image');
});

test('the handbook and note contents stay out of the main bundle', () => {
  // Seo is in the main bundle (the room imports it); handbook data must only load on demand.
  const source = readFileSync(path.join(__dirname, 'Seo.js'), 'utf8');

  expect(source).not.toMatch(/from '\.\.\/data\/handbook/);
  expect(source).not.toMatch(/from '\.\.\/data\/notes/);
  expect(source).not.toMatch(/from '\.\/(?:handbook|notes)Seo'/);
  expect(source).toContain("import('./handbookSeo')");
  expect(source).toContain("import('./notesSeo')");
});
