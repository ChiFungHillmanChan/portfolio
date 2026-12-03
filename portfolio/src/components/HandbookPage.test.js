import { StrictMode } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import HandbookIndexPage from './HandbookIndexPage';
import HandbookPage from './HandbookPage';
import handbook from '../data/handbook';
import handbooks from '../data/handbooks';
import { postPath } from '../data/handbookPosts';
import * as handbookSupport from '../handbookSupport';

const { hasSupported, readLanguage, rememberReturnPath } = handbookSupport;

const SLUG = 'ai-engineer';
const HOME = '/handbook/ai-engineer';
const pad = (number) => String(number).padStart(2, '0');
const partCard = (part) => document.querySelector(`[data-part="${part.number}"]`);
const topicList = (part) => within(partCard(part)).getByRole('list', { name: `Topics in Part ${pad(part.number)}` });
// user-event 13 fires events outside React's act(), so React 18 applies the update a moment
// later: every click is awaited.
const chooseEnglish = async () => userEvent.click(screen.getByRole('radio', { name: 'English' }));
const chooseChinese = async () => userEvent.click(screen.getByRole('radio', { name: '繁體中文' }));

// Text written by the handbook itself (titles, intros) may mention anything; the page's own
// words may not mention downloads or PDFs. This strips the handbook's text before checking.
const contentStrings = () => ['zh', 'en'].flatMap((lang) => [
  handbook.preface[lang].title,
  ...handbook.parts.flatMap((part) => [
    part[lang].title,
    part[lang].intro,
    ...part.topics.map((topic) => topic[lang].title),
  ]),
]).sort((a, b) => b.length - a.length);
const pageChrome = () => contentStrings()
  .reduce((text, content) => text.split(content).join(' '), document.body.textContent);
const expectNoDownloads = () => {
  expect(document.querySelectorAll('a[href*=".pdf"]')).toHaveLength(0);
  expect(document.querySelectorAll('[download]')).toHaveLength(0);
  expect(pageChrome()).not.toMatch(/download|PDF/i);
};

const Address = () => {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname}{search}</output>;
};
const address = () => screen.getByTestId('address').textContent;

const routes = (entry) => (
  <MemoryRouter initialEntries={[entry]}>
    <Routes>
      <Route path="/handbook" element={<HandbookIndexPage />} />
      <Route path="/handbook/:slug" element={<HandbookPage />} />
      <Route path="/handbook/:slug/:post/*" element={<p>A post</p>} />
    </Routes>
    <Address />
  </MemoryRouter>
);
const renderAt = (entry = HOME) => render(routes(entry));
// StrictMode as in src/index.js: in development React mounts, unmounts and remounts each
// component, so an effect that only works on a single mount fails here as it would in the app.
const renderStrictAt = (entry = HOME) => render(<StrictMode>{routes(entry)}</StrictMode>);

const configuredHandbooks = [...handbooks];
beforeEach(() => {
  window.localStorage.clear();
});
afterEach(() => {
  handbooks.splice(0, handbooks.length, ...configuredHandbooks);
  jest.restoreAllMocks();
});

describe('handbook catalogue', () => {
  test('lists only the AI engineer handbook, under Free, linking to its own page', () => {
    renderAt('/handbook');

    expect(screen.getByRole('heading', { name: 'Free' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Paid' })).not.toBeInTheDocument();
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', HOME);
    expect(links[0]).toHaveTextContent('AI 軟件工程師完整學習手冊');
    expect(links[0]).toHaveTextContent('10 parts · 80 topics · Free to read');
    expect(links[0]).toHaveTextContent('目標：成為 Software Engineer 或 AI Engineer 之路');
    expect(screen.getByText('Study guides I have written, to read on this site one topic at a time.')).toBeInTheDocument();
  });

  test('says nothing about downloads or PDFs', () => {
    renderAt('/handbook');
    expectNoDownloads();
  });

  test('a paid handbook appears in its own Paid section', () => {
    handbooks.push({ ...configuredHandbooks[0], slug: 'another', access: 'paid', title: 'Another handbook' });
    renderAt('/handbook');

    const paid = screen.getByRole('heading', { name: 'Paid' }).closest('section');
    expect(within(paid).getByRole('link')).toHaveTextContent('Another handbook');
    const free = screen.getByRole('heading', { name: 'Free' }).closest('section');
    expect(within(free).getAllByRole('link')).toHaveLength(1);
  });

  test('an unknown handbook address goes back to the catalogue', () => {
    renderAt('/handbook/does-not-exist');

    expect(screen.getByRole('heading', { name: 'Handbooks' })).toBeInTheDocument();
    expect(address()).toBe('/handbook');
  });
});

describe('handbook home', () => {
  test('shows the title, the 目標, the numbers and that it is free to read', () => {
    renderAt();

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('AI 軟件工程師完整學習手冊');
    expect(document.querySelector('header')).toHaveTextContent('目標：成為 Software Engineer 或 AI Engineer 之路');
    const stats = document.querySelector('dl');
    expect(stats).toHaveTextContent(`${handbook.stats.parts}parts`);
    expect(stats).toHaveTextContent(`${handbook.stats.topics}topics`);
    expect(stats).toHaveTextContent(`${handbook.stats.diagrams}diagrams`);
    expect(stats).toHaveTextContent(`${handbook.stats.questions}Q&As`);
    expect(screen.getAllByText('80 topics in 10 parts, free to read.').length).toBeGreaterThan(0);
  });

  test('says nothing about downloads or PDFs, in either language', async () => {
    renderAt();
    expectNoDownloads();
    await chooseEnglish();
    expectNoDownloads();
  });

  test('every topic is a link to its post, with its reading time', () => {
    renderAt();

    let count = 0;
    handbook.parts.forEach((part) => {
      const links = within(topicList(part)).getAllByRole('link');
      expect(links).toHaveLength(part.topics.length);
      part.topics.forEach((topic, index) => {
        expect(links[index]).toHaveAttribute('href', `${HOME}/${topic.slug}`);
        expect(links[index]).toHaveTextContent(topic.number);
        expect(links[index]).toHaveTextContent(topic.zh.title);
        expect(links[index]).toHaveTextContent(`${topic.zh.readingMinutes} min`);
      });
      count += links.length;
    });
    expect(count).toBe(80);
  });

  test('each part shows its title and what it is for', () => {
    renderAt();

    handbook.parts.forEach((part) => {
      const card = partCard(part);
      expect(within(card).getByRole('heading', { level: 3 })).toHaveTextContent(`${pad(part.number)}${part.zh.title}`);
      expect(card).toHaveTextContent(part.zh.intro);
      expect(card).toHaveTextContent(`${part.topics.length} topics`);
    });
  });

  test('each part’s Start reading goes to its first topic', () => {
    renderAt();

    handbook.parts.forEach((part) => {
      const start = within(partCard(part)).getByRole('link', { name: new RegExp(`^Start reading Part ${pad(part.number)}`) });
      expect(start).toHaveAttribute('href', `${HOME}/${part.topics[0].slug}`);
      expect(start).toHaveTextContent(/^Start reading$/);
    });
  });

  test('links to the preface', () => {
    renderAt();
    expect(screen.getByRole('link', { name: 'Read the preface' })).toHaveAttribute('href', `${HOME}/preface`);
  });

  test('choosing English links every post in English, and the choice is remembered', async () => {
    const { unmount } = renderAt();
    expect(screen.getByRole('radio', { name: '繁體中文' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('Language')).toBeInTheDocument();

    await chooseEnglish();
    expect(screen.getByRole('radio', { name: 'English' })).toHaveAttribute('aria-checked', 'true');
    expect(readLanguage(SLUG)).toBe('en');
    const check = () => {
      handbook.parts.forEach((part) => {
        const links = within(topicList(part)).getAllByRole('link');
        part.topics.forEach((topic, index) => {
          expect(links[index]).toHaveAttribute('href', postPath(SLUG, topic.slug, 'en'));
          expect(links[index]).toHaveTextContent(topic.en.title);
          expect(links[index]).toHaveTextContent(`${topic.en.readingMinutes} min`);
        });
        expect(partCard(part)).toHaveTextContent(part.en.intro);
        expect(within(partCard(part)).getByRole('link', { name: /^Start reading/ }))
          .toHaveAttribute('href', postPath(SLUG, part.topics[0].slug, 'en'));
      });
      expect(screen.getByRole('link', { name: 'Read the preface' })).toHaveAttribute('href', `${HOME}/preface/en`);
    };
    check();

    unmount();
    renderAt();
    expect(screen.getByRole('radio', { name: 'English' })).toHaveAttribute('aria-checked', 'true');
    check();

    await chooseChinese();
    expect(readLanguage(SLUG)).toBe('zh-HK');
    expect(screen.getByRole('link', { name: 'Read the preface' })).toHaveAttribute('href', `${HOME}/preface`);
  });

  test('the language choice is at least 44px tall on a phone', () => {
    renderAt();
    ['English', '繁體中文'].forEach((name) => {
      const radio = screen.getByRole('radio', { name });
      expect(radio.className).toMatch(/(^|\s)min-h-\[44px\](\s|$)/);
      expect(radio.className).toMatch(/(^|\s)sm:min-h-0(\s|$)/);
    });
  });

  test('on a phone a part opens and closes its topics', async () => {
    renderAt();
    const part = handbook.parts[0];
    const toggle = within(partCard(part)).getByRole('button', { name: `What is inside (${part.topics.length} topics)` });
    const details = document.getElementById(toggle.getAttribute('aria-controls'));

    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(details.className).toMatch(/(^|\s)hidden(\s|$)/);
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveTextContent('Hide topics');
    expect(details.className).toMatch(/(^|\s)block(\s|$)/);
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  test('ends with the optional support box, carrying the home reference in the chosen language', async () => {
    renderAt();
    expect(screen.getByRole('heading', { name: 'Found this useful?' })).toBeInTheDocument();
    const reference = () => new URL(screen.getByRole('link', { name: 'HK$10' }).href).searchParams.get('client_reference_id');
    expect(reference()).toBe('ai-engineer__home__zh');
    await chooseEnglish();
    expect(reference()).toBe('ai-engineer__home__en');
  });

  test('says when model names and prices were last checked', () => {
    renderAt();
    expect(screen.getByText(/last checked on 28 November 2026/)).toBeInTheDocument();
  });
});

describe('leaving checkout without paying', () => {
  test('goes straight back to the post the reader was on, with no dialog', () => {
    rememberReturnPath(SLUG, `${HOME}/git/en`);
    renderAt(`${HOME}?back=1`);

    expect(address()).toBe(`${HOME}/git/en`);
    expect(screen.getByText('A post')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(hasSupported(SLUG)).toBe(false);
  });

  test('with no remembered post it stays on the handbook home, with a clean address', () => {
    renderAt(`${HOME}?back=1`);

    expect(address()).toBe(HOME);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('AI 軟件工程師完整學習手冊');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('a remembered path outside the handbook, or to no known post, is ignored', () => {
    for (const path of ['/about', `${HOME}/no-such-post`, `${HOME}/git/fr`, `${HOME}/git/en/extra`]) {
      rememberReturnPath(SLUG, path);
      const { unmount } = renderAt(`${HOME}?back=1`);
      expect(address()).toBe(HOME);
      unmount();
    }
  });

  test('the way back is used once: it is forgotten after the return', () => {
    rememberReturnPath(SLUG, `${HOME}/git`);
    const { unmount } = renderAt(`${HOME}?back=1`);
    expect(address()).toBe(`${HOME}/git`);
    unmount();

    renderAt(`${HOME}?back=1`);
    expect(address()).toBe(HOME);
  });

  test('under StrictMode it still goes back to the post', () => {
    rememberReturnPath(SLUG, `${HOME}/git`);
    renderStrictAt(`${HOME}?back=1`);
    expect(address()).toBe(`${HOME}/git`);
  });
});

describe('coming back from checkout', () => {
  const backLink = () => screen.queryByRole('link', { name: /^Back to/ });

  test('thanks the reader, offers the way back to the post, and cleans the address', () => {
    rememberReturnPath(SLUG, `${HOME}/git`);
    renderAt(`${HOME}?thanks=1`);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Thank you for your support' })).toBeInTheDocument();
    expect(backLink()).toHaveAttribute('href', `${HOME}/git`);
    expect(backLink()).toHaveTextContent('Back to Git');
    expect(address()).toBe(HOME);
    expect(hasSupported(SLUG)).toBe(true);
    expect(screen.getByRole('heading', { name: 'Thank you for supporting this handbook' })).toBeInTheDocument();
    expectNoDownloads();
  });

  test('the way back keeps the language of the post', () => {
    const topic = handbook.parts[2].topics[0];
    rememberReturnPath(SLUG, `${HOME}/${topic.slug}/en`);
    renderAt(`${HOME}?thanks=1`);

    expect(backLink()).toHaveAttribute('href', `${HOME}/${topic.slug}/en`);
    expect(backLink()).toHaveTextContent(`Back to ${topic.en.title}`);
  });

  const NOW_READ_HERE = 'The handbook is now read on this site: every topic is listed below.';

  test('thanks dialog without a remembered post', () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('blocked'); });
    renderAt(`${HOME}?thanks=1`);

    expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'Thank you for your support' })).toBeInTheDocument();
    expect(backLink()).toBeNull();
    expect(address()).toBe(HOME);
  });

  test('a supporter with no post to go back to (an old Payment Link) is told the handbook is read here', () => {
    renderAt(`${HOME}?thanks=1`);
    expect(within(screen.getByRole('dialog')).getByText(NOW_READ_HERE)).toBeInTheDocument();
    expectNoDownloads();
  });

  test('a supporter with a post to go back to is not told that', () => {
    rememberReturnPath(SLUG, `${HOME}/git`);
    renderAt(`${HOME}?thanks=1`);
    expect(backLink()).not.toBeNull();
    expect(screen.queryByText(NOW_READ_HERE)).toBeNull();
  });

  test('a path outside the handbook, or to no known post, gets no way back', () => {
    rememberReturnPath(SLUG, '/about');
    const { unmount } = renderAt(`${HOME}?thanks=1`);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(backLink()).toBeNull();
    unmount();

    rememberReturnPath(SLUG, `${HOME}/no-such-post`);
    renderAt(`${HOME}?thanks=1`);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(backLink()).toBeNull();
  });

  test('under StrictMode it thanks only once and still offers the way back', () => {
    const mark = jest.spyOn(handbookSupport, 'markSupported');
    rememberReturnPath(SLUG, `${HOME}/git`);
    renderStrictAt(`${HOME}?thanks=1`);

    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(mark).toHaveBeenCalledTimes(1);
    expect(backLink()).toHaveAttribute('href', `${HOME}/git`);
    expect(address()).toBe(HOME);
  });

  test('the dialog closes with Close or Escape, and a plain visit does not thank again', async () => {
    const { unmount } = renderAt(`${HOME}?thanks=1`);
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount();

    const again = renderAt(`${HOME}?thanks=1`);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    again.unmount();

    renderAt();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Thank you for supporting this handbook' })).toBeInTheDocument();
  });
});
