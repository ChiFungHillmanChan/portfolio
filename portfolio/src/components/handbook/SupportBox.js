import React, { useEffect, useRef, useState } from 'react';
import supportLinks, { isHandbookCheckout, isStripeCheckoutUrl } from '../../data/supportLinks';
import { goToCheckout, hasSupported, rememberReturnPath } from '../../handbookSupport';

// Lets the payment say which handbook post it came from (Stripe keeps it on the checkout
// session as client_reference_id; letters, digits, - and _ only).
const withReference = (url, reference) => {
  const link = new URL(url);
  link.searchParams.set('client_reference_id', reference);
  return link.toString();
};

const CHECKOUT_FAILED = 'Stripe checkout could not be opened. Please try again in a moment.';

// The amount typed under "Customise": a whole number within the range, or null.
const typedAmount = (typed, custom) => {
  if (!custom || !/^\d+$/.test(typed)) return null;
  const amount = Number(typed);
  return amount >= custom.minimum && amount <= custom.maximum ? amount : null;
};

// Asks the handbook Worker to open a Stripe Checkout for the typed amount. Resolves to the
// checkout address, or throws an Error whose message can be shown to the reader.
const openCustomCheckout = async (custom, amount, reference) => {
  let response;
  try {
    response = await fetch(custom.checkout, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount, reference }),
    });
  } catch {
    throw new Error(CHECKOUT_FAILED);
  }
  const answer = await response.json().catch(() => null);
  if (response.ok && answer && isStripeCheckoutUrl(answer.url)) return answer.url;
  throw new Error(answer && typeof answer.error === 'string' ? answer.error : CHECKOUT_FAILED);
};

const validCustom = (custom) => Boolean(custom)
  && isHandbookCheckout(custom.checkout)
  && Number.isFinite(custom.minimum)
  && Number.isFinite(custom.maximum);

const amountButton = 'rounded-lg border border-gray-300 dark:border-gray-500 px-5 py-2.5 text-center font-semibold text-gray-800 dark:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors';
const primaryButton = 'rounded-lg px-5 py-2.5 text-center font-semibold text-white bg-gray-800 hover:bg-gray-900 dark:text-gray-900 dark:bg-white dark:hover:bg-gray-200 transition-colors';
const disabledButton = 'rounded-lg px-5 py-2.5 text-center font-semibold cursor-not-allowed bg-gray-200 text-gray-500 dark:bg-gray-700 dark:text-gray-400';

// The optional "support this handbook" card at the end of a post and on the handbook home.
// Reading is always free: nothing here blocks or interrupts it.
const SupportBox = ({ handbookSlug, reference, returnPath }) => {
  const { currencySymbol } = supportLinks;
  const tiers = supportLinks.handbookTiers.filter((tier) => isStripeCheckoutUrl(tier.url));
  const custom = validCustom(supportLinks.handbookCustom) ? supportLinks.handbookCustom : null;

  const [supported] = useState(() => hasSupported(handbookSlug));
  const [customising, setCustomising] = useState(false);
  const [typed, setTyped] = useState('');
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState(null);
  const amountRef = useRef(null);
  // Cleared on unmount, so a checkout that answers after the reader left is never followed.
  // Set again on every mount: in development StrictMode mounts, unmounts and remounts.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // Back from Stripe with the browser's Back button, the page can be restored exactly as it was
  // left ("Opening Stripe…"); let the reader try again.
  useEffect(() => {
    const restored = (event) => { if (event.persisted) setOpening(false); };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);
  useEffect(() => {
    if (customising) amountRef.current?.focus();
  }, [customising]);

  if (tiers.length === 0 && !custom) return null;

  const money = (value) => `${currencySymbol}${value.toLocaleString('en-GB')}`;
  const amount = typedAmount(typed, custom);
  const invalid = typed !== '' && amount === null;
  const range = custom ? `${money(custom.minimum)} to ${money(custom.maximum)}` : '';
  const hint = invalid
    ? `Choose a whole amount from ${range}.`
    : amount === null
      ? `Type any whole amount from ${range}.`
      : `You will pay ${money(amount)} on Stripe’s secure checkout.`;

  const remember = () => rememberReturnPath(handbookSlug, returnPath);

  const payCustom = async () => {
    if (amount === null || opening) return;
    setOpening(true);
    setProblem(null);
    try {
      const url = await openCustomCheckout(custom, amount, reference);
      if (!mounted.current) return;
      remember();
      goToCheckout(url);
    } catch (error) {
      if (!mounted.current) return;
      setProblem(error.message);
      setOpening(false);
    }
  };

  return (
    <section
      aria-labelledby="support-box-title"
      className="my-10 rounded-2xl border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 p-6 md:p-8"
    >
      <h2 id="support-box-title" className="text-xl font-semibold mb-2 dark:text-white">
        {supported ? 'Thank you for supporting this handbook' : 'Found this useful?'}
      </h2>
      <p className="text-gray-700 dark:text-gray-200 mb-4">
        This handbook is free to read. If it helped you, you can support it with a one-off
        contribution. It is completely optional.
      </p>

      <div className="flex flex-wrap items-center gap-3 mb-3">
        {tiers.map((tier) => (
          <a
            key={tier.amount}
            href={withReference(tier.url, reference)}
            rel="noreferrer"
            onClick={remember}
            className={amountButton}
          >
            {`${currencySymbol}${tier.amount}`}
          </a>
        ))}
        {custom && (
          <button
            type="button"
            aria-expanded={customising}
            disabled={opening}
            onClick={() => { setCustomising(true); setProblem(null); }}
            className={`${amountButton} disabled:cursor-not-allowed disabled:opacity-60`}
          >
            Customise
          </button>
        )}
      </div>

      {custom && customising && (
        <div className="mb-3">
          <div className="flex flex-wrap items-stretch gap-3">
            <div className={`flex items-center rounded-lg border bg-white dark:bg-gray-900 focus-within:ring-2 focus-within:ring-gray-800 dark:focus-within:ring-white ${invalid
              ? 'border-red-600 dark:border-red-400'
              : 'border-gray-300 dark:border-gray-500'}`}
            >
              <span aria-hidden="true" className="pl-4 pr-1 font-semibold text-gray-500 dark:text-gray-400">{currencySymbol}</span>
              <label htmlFor="support-amount" className="sr-only">Your amount in {currencySymbol}</label>
              <input
                id="support-amount"
                ref={amountRef}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                maxLength={8}
                placeholder="Amount"
                value={typed}
                readOnly={opening}
                aria-invalid={invalid}
                aria-describedby="support-hint"
                onChange={(event) => {
                  setTyped(event.target.value.trim());
                  setProblem(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    payCustom();
                  }
                }}
                // 16px text: anything smaller makes iOS zoom the page when the box is focused.
                className="w-32 min-w-0 rounded-r-lg bg-transparent py-2.5 pr-4 text-base font-semibold text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 outline-none"
              />
            </div>
            <button
              type="button"
              disabled={amount === null || opening}
              onClick={payCustom}
              className={amount === null || opening ? disabledButton : primaryButton}
            >
              {opening ? 'Opening Stripe…' : 'Support'}
            </button>
          </div>
          <p
            id="support-hint"
            aria-live="polite"
            className={`mt-2 text-xs ${invalid ? 'text-red-700 dark:text-red-300' : 'text-gray-500 dark:text-gray-400'}`}
          >
            {hint}
          </p>
          {problem && (
            <p role="alert" className="mt-2 rounded-lg bg-red-50 dark:bg-red-900/30 px-3 py-2 text-sm text-red-800 dark:text-red-200">
              {problem}
            </p>
          )}
        </div>
      )}

      <p className="text-xs text-gray-500 dark:text-gray-400">
        Payment happens on Stripe’s secure checkout, so your card details never reach this site.
      </p>
    </section>
  );
};

export default SupportBox;
