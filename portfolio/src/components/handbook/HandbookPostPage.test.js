import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import HandbookPostPage from './HandbookPostPage';
import handbook from '../../data/handbook';
import { findPost, neighbours } from '../../data/handbookPosts';

const SLUG = 'function-calling-and-tool-use';
const ZH_PATH = `/handbook/ai-engineer/${SLUG}`;
const EN_PATH = `${ZH_PATH}/en`;
const post = findPost(handbook, SLUG);

const FRAGMENT = '<h3 id="concept" class="sub concept"><span>概念</span></h3><p>Fragment body text</p>'
  + '<h3 id="key-points" class="sub core"><span>核心重點</span></h3><p>Key points text</p>';
const SITE_INDEX = '<!DOCTYPE html><html lang="en"><head><title>Hillman Chan</title></head><body><div id="root"></div></body></html>';

const answer = (body, { ok = true, status = 200 } = {}) => Promise.resolve({
  ok,
  status,
  text: () => Promise.resolve(body),
});

const Address = () => {
  const { pathname, search, hash } = useLocation();
  return <output data-testid="address">{pathname}{search}{hash}</output>;
};

const routes = (entry) => (
  <MemoryRouter initialEntries={[entry]}>
    <Routes>
      <Route path="/handbook" element={<p>Handbook index</p>} />
      <Route path="/handbook/:slug" element={<p>Handbook home</p>} />
      <Route path="/handbook/:slug/:post" element={<HandbookPostPage />} />
      <Route path="/handbook/:slug/:post/en" element={<HandbookPostPage />} />
    </Routes>
    <Address />
  </MemoryRouter>
);
const renderAt = (entry = ZH_PATH) => render(routes(entry));
const address = () => screen.getByTestId('address').textContent;
const article = () => document.querySelector('.handbook-article');
const articleLoaded = () => waitFor(() => expect(article()).toHaveTextContent('Fragment body text'));

const realFetch = global.fetch;
const realScrollTo = window.scrollTo;
const realScrollIntoView = Element.prototype.scrollIntoView;
beforeEach(() => {
  window.localStorage.clear();
  global.fetch = jest.fn(() => answer(FRAGMENT));
  window.scrollTo = jest.fn();
  Element.prototype.scrollIntoView = jest.fn();
});
afterEach(() => {
  global.fetch = realFetch;
  window.scrollTo = realScrollTo;
  Element.prototype.scrollIntoView = realScrollIntoView;
  delete navigator.share;
  delete navigator.clipboard;
  delete window.IntersectionObserver;
});

describe('HandbookPostPage', () => {
  test('shows the number, title, meta row, page sections and the fetched article', async () => {
    renderAt();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    await articleLoaded();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();

    expect(screen.getByRole('heading', { level: 1, name: '3.1 Function Calling and Tool Use' })).toBeInTheDocument();
    expect(screen.getByText(`${post.zh.readingMinutes} min read`)).toBeInTheDocument();
    expect(screen.getByText('Last checked 28 November 2026')).toBeInTheDocument();

    const onThisPage = screen.getAllByRole('navigation', { name: 'On this page' });
    expect(onThisPage.length).toBeGreaterThan(0);
    onThisPage.forEach((nav) => {
      const hrefs = within(nav).getAllByRole('link').map((link) => link.getAttribute('href'));
      expect(hrefs).toHaveLength(10);
      expect(hrefs).toEqual(post.zh.sections.map((section) => `#${section.id}`));
    });

    expect(article().querySelector('h3#concept')).not.toBeNull();
    expect(article().closest('[lang]')).toHaveAttribute('lang', 'zh-HK');
    expect(global.fetch).toHaveBeenCalledWith(
      `/handbook-content/ai-engineer/${SLUG}.zh.html?v=${post.zh.hash}`,
      expect.anything(),
    );
  });

  test('links to the neighbouring posts and highlights this one in the book contents', async () => {
    renderAt();
    await articleLoaded();
    const { previous, next } = neighbours(handbook, SLUG);

    const previousLink = screen.getByRole('link', { name: new RegExp(`Previous.*${previous.number}`) });
    expect(previousLink).toHaveAttribute('href', `/handbook/ai-engineer/${previous.slug}`);
    expect(previous.number).toBe('2.11');
    const nextLink = screen.getByRole('link', { name: new RegExp(`Next.*${next.number}`) });
    expect(nextLink).toHaveAttribute('href', `/handbook/ai-engineer/${next.slug}`);
    expect(next.number).toBe('3.2');

    const contents = screen.getAllByRole('navigation', { name: 'Book contents' });
    contents.forEach((nav) => {
      const links = within(nav).getAllByRole('link');
      expect(links).toHaveLength(81);
      const current = links.filter((link) => link.getAttribute('aria-current') === 'page');
      expect(current).toHaveLength(1);
      expect(current[0]).toHaveAttribute('href', ZH_PATH);
    });
  });

  test('the English post fetches the English fragment and links back to the Chinese one', async () => {
    renderAt(EN_PATH);
    await articleLoaded();

    expect(global.fetch.mock.calls[0][0]).toMatch(new RegExp(`\\.en\\.html\\?v=${post.en.hash}$`));
    expect(screen.getByRole('link', { name: '繁體中文' })).toHaveAttribute('href', ZH_PATH);
    expect(screen.getByRole('link', { name: 'English' })).toHaveAttribute('aria-current', 'page');
    expect(article().closest('[lang]')).toHaveAttribute('lang', 'en');
    const { next } = neighbours(handbook, SLUG);
    expect(screen.getByRole('link', { name: new RegExp(`Next.*${next.number}`) }))
      .toHaveAttribute('href', `/handbook/ai-engineer/${next.slug}/en`);
    // The handbook home follows the language the reader opened.
    expect(window.localStorage.getItem('handbook-language:ai-engineer')).toBe('en');
  });

  test('ends with the author, the support box for this post and no file links', async () => {
    renderAt(EN_PATH);
    await articleLoaded();

    expect(screen.getByText('Hillman Chan')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'More about me' })).toHaveAttribute('href', '/about');
    expect(screen.getByRole('heading', { name: 'Found this useful?' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'HK$10' }).getAttribute('href'))
      .toContain('client_reference_id=ai-engineer__t03-1__en');
    expect(document.querySelector('[download]')).toBeNull();
    expect(document.querySelector('a[href*=".pdf"]')).toBeNull();
    expect(document.body.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  describe('a fragment request answered with the site\'s index.html is treated as an error', () => {
    test.each([
      ['the site index page', () => answer(SITE_INDEX)],
      ['a page holding the app root', () => answer('  <html><body><div id="root"></div></body></html>')],
      ['a failed request', () => answer('Not found', { ok: false, status: 404 })],
      ['a network error', () => Promise.reject(new TypeError('Failed to fetch'))],
    ])('%s shows a retry message, and Retry fetches again', async (_, failing) => {
      global.fetch.mockImplementationOnce(failing);
      renderAt();

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('This post could not be loaded');
      expect(article()).toBeNull();
      expect(document.body.textContent).not.toContain('Hillman Chan | ');

      fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
      await articleLoaded();
      expect(global.fetch).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });

  test('a slow answer for the previous post never replaces the current one', async () => {
    let answerFirst;
    global.fetch
      .mockImplementationOnce(() => new Promise((resolve) => { answerFirst = resolve; }))
      .mockImplementation(() => answer('<p>Fragment body text of the next post</p>'));
    renderAt();

    const { next } = neighbours(handbook, SLUG);
    fireEvent.click(screen.getByRole('link', { name: new RegExp(`Next.*${next.number}`) }));
    expect(address()).toBe(`/handbook/ai-engineer/${next.slug}`);
    await waitFor(() => expect(article()).toHaveTextContent('of the next post'));

    await act(async () => {
      answerFirst({ ok: true, status: 200, text: () => Promise.resolve('<p>Old post</p>') });
    });
    expect(article()).toHaveTextContent('of the next post');
    expect(article()).not.toHaveTextContent('Old post');
    expect(window.scrollTo).toHaveBeenCalled();
  });

  test('scrolls to the section named in the address once the article is in', async () => {
    renderAt(`${ZH_PATH}#key-points`);
    await articleLoaded();

    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
    expect(Element.prototype.scrollIntoView.mock.instances[0]).toBe(document.getElementById('key-points'));
  });

  test('highlights the section being read when the browser can tell', async () => {
    let report;
    window.IntersectionObserver = class {
      constructor(callback) { report = callback; }

      observe() {}

      disconnect() {}
    };
    const tops = { concept: -400, 'key-points': 900 };
    const realRect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function rect() {
      return { top: this.id in tops ? tops[this.id] : 0 };
    };
    try {
      renderAt();
      await articleLoaded();
      await waitFor(() => expect(report).toBeDefined());
      const current = (name) => screen.getAllByRole('navigation', { name: 'On this page' })
        .map((nav) => within(nav).getByRole('link', { name }).getAttribute('aria-current'));

      act(() => report([]));
      expect(current('概念')).toEqual(['location', 'location']);
      expect(current('核心重點')).toEqual([null, null]);

      // A jump past the reading line (no observer report): the scroll check catches it.
      tops['key-points'] = 120;
      act(() => {
        window.dispatchEvent(new Event('scroll'));
      });
      await waitFor(() => expect(current('核心重點')).toEqual(['location', 'location']));
      expect(current('概念')).toEqual([null, null]);
    } finally {
      Element.prototype.getBoundingClientRect = realRect;
    }
  });

  test('the language switch keeps the section being read, and adds nothing when none is', async () => {
    let report;
    window.IntersectionObserver = class {
      constructor(callback) { report = callback; }

      observe() {}

      disconnect() {}
    };
    const tops = { concept: 500, 'key-points': 900 };
    const realRect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function rect() {
      return { top: this.id in tops ? tops[this.id] : 0 };
    };
    try {
      renderAt();
      await articleLoaded();
      await waitFor(() => expect(report).toBeDefined());
      const english = () => screen.getByRole('link', { name: 'English' });
      const chinese = () => screen.getByRole('link', { name: '繁體中文' });

      act(() => report([]));
      expect(english()).toHaveAttribute('href', EN_PATH);
      expect(chinese()).toHaveAttribute('href', ZH_PATH);

      tops['key-points'] = 100;
      tops.concept = -400;
      act(() => report([]));
      expect(english()).toHaveAttribute('href', `${EN_PATH}#key-points`);
      expect(chinese()).toHaveAttribute('href', `${ZH_PATH}#key-points`);

      fireEvent.click(english());
      await waitFor(() => expect(address()).toBe(`${EN_PATH}#key-points`));
    } finally {
      Element.prototype.getBoundingClientRect = realRect;
    }
  });

  test('the language switch and Copy link are at least 44px tall on a phone', async () => {
    renderAt();
    await articleLoaded();
    const controls = [
      screen.getByRole('link', { name: 'English' }),
      screen.getByRole('link', { name: '繁體中文' }),
      screen.getByRole('button', { name: /Copy link/ }),
    ];
    controls.forEach((control) => {
      expect(control.className).toMatch(/(^|\s)min-h-\[44px\](\s|$)/);
      expect(control.className).toMatch(/(^|\s)sm:min-h-0(\s|$)/);
    });
  });

  describe('unknown or oddly written post addresses', () => {
    test.each([
      ['/handbook/ai-engineer/nope', '/handbook/ai-engineer'],
      ['/handbook/ai-engineer/nope/en', '/handbook/ai-engineer'],
      ['/handbook/ai-engineer/Function-Calling-And-Tool-Use', ZH_PATH],
      ['/handbook/ai-engineer/function-calling-and-tool-use/', ZH_PATH],
      ['/handbook/ai-engineer/Function-Calling-And-Tool-Use/EN/', EN_PATH],
      ['/handbook/AI-Engineer/function-calling-and-tool-use#key-points', `${ZH_PATH}#key-points`],
      ['/handbook/ai-engineer/Function-Calling-And-Tool-Use?ref=newsletter#key-points', `${ZH_PATH}?ref=newsletter#key-points`],
      ['/handbook/ai-engineer/function-calling-and-tool-use/EN?utm_source=x', `${EN_PATH}?utm_source=x`],
      ['/handbook/no-such-book/function-calling-and-tool-use', '/handbook'],
    ])('%s becomes %s', async (entry, expected) => {
      renderAt(entry);
      await waitFor(() => expect(address()).toBe(expected));
    });
  });

  test('the post page loads the Noto Sans HK stylesheet once', async () => {
    const fontLinks = () => document.head.querySelectorAll('link[href*="family=Noto+Sans+HK"]');
    fontLinks().forEach((link) => link.remove());

    const view = renderAt();
    await articleLoaded();
    view.unmount();
    renderAt(EN_PATH);
    await articleLoaded();

    expect(fontLinks()).toHaveLength(1);
    expect(fontLinks()[0]).toHaveAttribute('rel', 'stylesheet');
    expect(fontLinks()[0]).toHaveAttribute(
      'href',
      'https://fonts.googleapis.com/css2?family=Noto+Sans+HK:wght@400;500;700&display=swap',
    );
  });

  test('Copy link opens the share sheet where the browser has one', async () => {
    const share = jest.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'share', { value: share, configurable: true, writable: true });
    renderAt(EN_PATH);
    await articleLoaded();

    fireEvent.click(screen.getByRole('button', { name: /Copy link/ }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0][0]).toEqual(expect.objectContaining({
      url: `${window.location.origin}${EN_PATH}`,
      title: '3.1 Function Calling and Tool Use',
    }));
  });

  test('Copy link copies the address where there is no share sheet', async () => {
    const writeText = jest.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true, writable: true });
    renderAt();
    await articleLoaded();

    const button = screen.getByRole('button', { name: /Copy link/ });
    expect(button.querySelector('svg')).not.toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}${ZH_PATH}`));
    expect(await screen.findByText('Link copied')).toBeInTheDocument();
  });
});
