import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SupportBox from './SupportBox';
import supportLinks from '../../data/supportLinks';
import { goToCheckout, markSupported } from '../../handbookSupport';

jest.mock('../../handbookSupport', () => ({
  ...jest.requireActual('../../handbookSupport'),
  goToCheckout: jest.fn(),
}));

const REFERENCE = 'ai-engineer__t03-1__en';
const RETURN_PATH = '/handbook/ai-engineer/some-post/en';
const renderBox = () => render(
  <SupportBox handbookSlug="ai-engineer" reference={REFERENCE} returnPath={RETURN_PATH} />,
);
const savedReturn = () => JSON.parse(window.localStorage.getItem('handbook-return-path'));
const original = JSON.parse(JSON.stringify(supportLinks));

const reply = (body, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) });

beforeEach(() => {
  window.localStorage.clear();
  goToCheckout.mockClear();
  global.fetch = jest.fn();
});
afterEach(() => {
  supportLinks.handbookTiers = original.handbookTiers;
  supportLinks.handbookCustom = original.handbookCustom;
});

const openCustomise = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Customise' }));
  return screen.getByRole('textbox');
};

describe('SupportBox', () => {
  test('asks softly, says support is optional and that card details never reach this site', () => {
    renderBox();
    expect(screen.getByRole('heading', { name: 'Found this useful?' })).toBeInTheDocument();
    expect(screen.getByText(/This handbook is free to read\. If it helped you, you can support it with a one-off contribution\. It is completely optional\./)).toBeInTheDocument();
    expect(screen.getByText(/Payment happens on Stripe’s secure checkout, so your card details never reach this site\./)).toBeInTheDocument();
  });

  test('offers HK$10, HK$20 and Customise, with no HK$0 and no download', () => {
    const { container } = renderBox();
    expect(screen.queryByText('HK$0')).toBeNull();
    expect(screen.getByRole('link', { name: 'HK$10' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'HK$20' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Customise' })).toBeInTheDocument();
    expect(container.querySelector('[download]')).toBeNull();
    expect(container.textContent).not.toMatch(/download|pdf/i);
  });

  test('the HK$20 link goes to a Stripe Payment Link carrying the post reference', () => {
    renderBox();
    const url = new URL(screen.getByRole('link', { name: 'HK$20' }).href);
    expect(url.hostname).toBe('buy.stripe.com');
    expect(url.searchParams.get('client_reference_id')).toBe(REFERENCE);
  });

  test('clicking a Payment Link remembers the post to return to and opens in the same tab', () => {
    renderBox();
    const link = screen.getByRole('link', { name: 'HK$10' });
    expect(link.getAttribute('target')).toBeNull();
    const stop = (event) => event.preventDefault();
    document.addEventListener('click', stop);
    fireEvent.click(link);
    document.removeEventListener('click', stop);
    expect(savedReturn()).toMatchObject({ slug: 'ai-engineer', path: RETURN_PATH });
  });

  test('Customise shows a focused 16px amount box and the range', async () => {
    renderBox();
    const amount = await openCustomise();
    expect(amount).toHaveFocus();
    expect(amount.className).toMatch(/\btext-base\b/);
    expect(screen.getByText('Type any whole amount from HK$5 to HK$5,000.')).toBeInTheDocument();
  });

  test.each(['4', '5001', '12.5', '0'])('%s shows the range error and never calls the Worker', async (typed) => {
    renderBox();
    const amount = await openCustomise();
    await userEvent.type(amount, `${typed}{enter}`);
    expect(screen.getByText('Choose a whole amount from HK$5 to HK$5,000.')).toBeInTheDocument();
    expect(amount).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Support' })).toBeDisabled();
    expect(global.fetch).not.toHaveBeenCalled();
    expect(goToCheckout).not.toHaveBeenCalled();
  });

  test('a valid amount is posted with the reference, then the reader is sent to Stripe', async () => {
    global.fetch.mockReturnValue(reply({ url: 'https://checkout.stripe.com/c/pay/cs_test_1' }));
    renderBox();
    const amount = await openCustomise();
    await userEvent.type(amount, '35');
    await userEvent.click(screen.getByRole('button', { name: 'Support' }));
    await waitFor(() => expect(goToCheckout).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_1'));
    const [path, init] = global.fetch.mock.calls[0];
    expect(path).toBe('/api/handbook/checkout');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ amount: 35, reference: REFERENCE });
    expect(savedReturn()).toMatchObject({ slug: 'ai-engineer', path: RETURN_PATH });
  });

  test('Enter submits the amount', async () => {
    global.fetch.mockReturnValue(reply({ url: 'https://checkout.stripe.com/c/pay/cs_test_2' }));
    renderBox();
    const amount = await openCustomise();
    await userEvent.type(amount, '120{enter}');
    await waitFor(() => expect(goToCheckout).toHaveBeenCalledTimes(1));
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).amount).toBe(120);
  });

  test('shows "Opening Stripe…" while waiting and ignores a second submit', async () => {
    let finish;
    global.fetch.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    renderBox();
    const amount = await openCustomise();
    await userEvent.type(amount, '35{enter}');
    expect(await screen.findByRole('button', { name: 'Opening Stripe…' })).toBeDisabled();
    await userEvent.type(amount, '{enter}');
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish({ ok: true, json: () => Promise.resolve({ url: 'https://checkout.stripe.com/c/pay/cs_test_3' }) });
    });
    expect(goToCheckout).toHaveBeenCalledTimes(1);
  });

  test('restores the button when the page comes back from the browser cache', async () => {
    let finish;
    global.fetch.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    renderBox();
    const amount = await openCustomise();
    await userEvent.type(amount, '35{enter}');
    await screen.findByRole('button', { name: 'Opening Stripe…' });
    act(() => {
      const event = new Event('pageshow');
      event.persisted = true;
      window.dispatchEvent(event);
    });
    expect(screen.getByRole('button', { name: 'Support' })).toBeEnabled();
    await act(async () => { finish({ ok: false, json: () => Promise.resolve(null) }); });
  });

  test("shows the Worker's error message with role=alert and lets the reader try again", async () => {
    global.fetch.mockReturnValue(reply({ error: 'That amount is not available right now.' }, false));
    renderBox();
    const amount = await openCustomise();
    await userEvent.type(amount, '35{enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('That amount is not available right now.');
    expect(goToCheckout).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Support' })).toBeEnabled();
  });

  test('a reply that is not a Stripe address is refused', async () => {
    global.fetch.mockReturnValue(reply({ url: 'https://evil.example.com/c/pay/x' }));
    renderBox();
    const amount = await openCustomise();
    await userEvent.type(amount, '35{enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be opened/);
    expect(goToCheckout).not.toHaveBeenCalled();
  });

  test('a network failure shows the generic message', async () => {
    global.fetch.mockReturnValue(Promise.reject(new Error('offline')));
    renderBox();
    const amount = await openCustomise();
    await userEvent.type(amount, '35{enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be opened/);
  });

  test('after the reader has supported, the heading thanks them and the buttons stay', () => {
    markSupported('ai-engineer');
    renderBox();
    expect(screen.getByRole('heading', { name: 'Thank you for supporting this handbook' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'HK$10' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Customise' })).toBeInTheDocument();
  });

  test('without a Stripe Payment Link the tier buttons are not shown', () => {
    supportLinks.handbookTiers = [
      { amount: 10, url: 'https://example.com/pay' },
      { amount: 20, url: 'https://buy.stripe.com/abc' },
    ];
    renderBox();
    expect(screen.queryByRole('link', { name: 'HK$10' })).toBeNull();
    expect(screen.getByRole('link', { name: 'HK$20' })).toBeInTheDocument();
  });

  test('renders nothing when there is no Stripe tier and Customise is not valid', () => {
    supportLinks.handbookTiers = [{ amount: 10, url: 'https://example.com/pay' }];
    supportLinks.handbookCustom = { checkout: 'https://evil.example.com/x', minimum: 5, maximum: 5000 };
    const { container } = renderBox();
    expect(container).toBeEmptyDOMElement();
  });
});
