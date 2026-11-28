import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import handbooks, { pdfUrl, releasedParts } from '../data/handbooks';
import supportLinks, { isHandbookCheckout, isStripeCheckoutUrl } from '../data/supportLinks';
import {
  goToCheckout, hasSupported, markSupported, readLanguage, rememberLanguage, rememberPendingDownload, takePendingDownload,
} from '../handbookSupport';

const partNumber = (part) => String(part.number).padStart(2, '0');
const partRange = (parts) => (parts.length === 0
  ? ''
  : parts.length === 1
    ? `Part ${partNumber(parts[0])}`
    : `Parts ${partNumber(parts[0])}–${partNumber(parts[parts.length - 1])}`);

// The two languages a part can be downloaded in. The page text stays English either way;
// the choice changes the part titles, intros, topic lists and the PDF that downloads.
const LANGUAGES = [
  { code: 'zh-HK', label: '繁體中文', name: 'Traditional Chinese' },
  { code: 'en', label: 'English', name: 'English' },
];
const languageName = (code) => LANGUAGES.find((entry) => entry.code === code).name;

// A part as shown in the chosen language. Parts without an English edition stay as they are.
const inLanguage = (part, language) => (language === 'en' && part.en
  ? { ...part, ...part.en, released: part.released }
  : part);

// Each topic with the page it starts on in this part's own PDF (not the full book, whose page
// numbers differ). For a released part the topic opens the PDF at that page in a new tab.
const TopicList = ({ topics, pages = [], href, muted, lang }) => (
  <ul className={`grid md:grid-cols-2 gap-x-6 gap-y-1 text-sm ${muted ? 'text-gray-500 dark:text-gray-400' : 'text-gray-700 dark:text-gray-200'}`}>
    {topics.map((topic, index) => {
      const page = pages[index];
      const pageLabel = page ? <span className="shrink-0 font-mono text-xs leading-5 text-gray-400">p.{page}</span> : null;
      return (
        <li key={topic} className="flex gap-2">
          <span className="font-mono text-xs leading-5 text-gray-400">{index + 1}</span>
          {href && page ? (
            <a
              href={`${href}#page=${page}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex flex-1 min-w-0 justify-between gap-2 hover:underline underline-offset-2"
              aria-label={`${topic}, page ${page}, opens the PDF`}
            >
              <span lang={lang}>{topic}</span>
              {pageLabel}
            </a>
          ) : (
            <span className="flex flex-1 min-w-0 justify-between gap-2">
              <span lang={lang}>{topic}</span>
              {pageLabel}
            </span>
          )}
        </li>
      );
    })}
  </ul>
);

// Lets the payment say which handbook, part and language it came from (Stripe keeps it on the
// checkout session as client_reference_id; letters, digits, - and _ only).
const withReference = (url, reference) => {
  const link = new URL(url);
  link.searchParams.set('client_reference_id', reference);
  return link.toString();
};

const primaryAction = 'block w-full rounded-lg px-6 py-3 text-center font-semibold text-white bg-gray-800 hover:bg-gray-900 dark:text-gray-900 dark:bg-white dark:hover:bg-gray-200 transition-colors';
const quietAction = 'mt-3 block w-full text-center text-sm text-gray-600 dark:text-gray-300 hover:underline';

// Starts a download without a click, used on the way back from checkout.
// The file is saved under its plain name; the ?v= part of the address is never in the file name.
const startDownload = (href, name) => {
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
};

const Modal = ({ titleId, onClose, children }) => {
  const dialogRef = useRef(null);

  useEffect(() => {
    const opener = document.activeElement;
    dialogRef.current?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      opener?.focus?.();
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="w-full max-w-md rounded-2xl bg-white dark:bg-gray-800 shadow-2xl p-6 md:p-8 outline-none"
      >
        {children}
      </div>
    </div>
  );
};

const optionClass = (selected) => `rounded-lg border px-3 py-3 text-center font-semibold transition-colors ${selected
  ? 'border-gray-800 bg-gray-800 text-white dark:border-white dark:bg-white dark:text-gray-900'
  : 'border-gray-300 dark:border-gray-500 text-gray-800 dark:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-700'}`;
const disabledAction = 'block w-full rounded-lg px-6 py-3 text-center font-semibold cursor-not-allowed bg-gray-200 text-gray-500 dark:bg-gray-700 dark:text-gray-400';
const optionDisabled = 'disabled:cursor-not-allowed disabled:opacity-60';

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

// The pop-up shown before a download. The reader picks an amount first, and zero is one of
// the amounts, so the download is never gated: zero gives the same file without paying.
const DownloadDialog = ({ part, language, href, reference, tiers, custom, currencySymbol, onPay, onClose }) => {
  const [choice, setChoice] = useState(null);
  const [typed, setTyped] = useState('');
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState(null);
  const amountRef = useRef(null);
  // Cleared when the pop-up closes, so a checkout that answers after Cancel is never followed.
  // Set again on every mount: in development StrictMode mounts, unmounts and remounts.
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);
  // Back from Stripe with the browser's Back button, the page can be restored exactly as it was
  // left ("Opening Stripe…"); let the reader try again.
  useEffect(() => {
    const restored = (event) => { if (event.persisted) setOpening(false); };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);
  useEffect(() => {
    if (choice === 'custom') amountRef.current?.focus();
  }, [choice]);

  const money = (amount) => `${currencySymbol}${amount.toLocaleString('en-GB')}`;
  const amount = typedAmount(typed, custom);
  const range = custom ? `${money(custom.minimum)} to ${money(custom.maximum)}` : '';
  const checkout = 'You will go to Stripe’s secure checkout, so your card details never reach this site. Your download starts as soon as you come back.';
  const customHint = () => {
    if (typed === '') return `Type any whole amount from ${range}.`;
    if (amount === null) return `Choose a whole amount from ${range}.`;
    return `You will pay ${money(amount)} on Stripe’s secure checkout, so your card details never reach this site. Your download starts as soon as you come back.`;
  };
  const options = [
    { key: 'free', label: `${currencySymbol}0`, hint: 'No payment. Your download starts straight away.' },
    ...tiers.map((tier) => ({
      key: `tier-${tier.amount}`,
      label: `${currencySymbol}${tier.amount}`,
      url: tier.url,
      hint: checkout,
    })),
    ...(custom ? [{ key: 'custom', label: 'Customise', hint: customHint() }] : []),
  ];
  const chosen = options.find((option) => option.key === choice);

  const choose = (key) => {
    setChoice(key);
    setProblem(null);
  };
  const payCustom = async () => {
    if (amount === null || opening) return;
    setOpening(true);
    setProblem(null);
    try {
      const url = await openCustomCheckout(custom, amount, reference);
      if (!open.current) return;
      onPay();
      goToCheckout(url);
    } catch (error) {
      if (!open.current) return;
      setProblem(error.message);
      setOpening(false);
    }
  };

  return (
    <Modal titleId="download-dialog-title" onClose={onClose}>
      <h2 id="download-dialog-title" className="text-xl font-semibold mb-1 dark:text-white">
        Download Part {partNumber(part)}
      </h2>
      <p className="text-gray-600 dark:text-gray-300 mb-4">
        {part.title} · {languageName(language)} · {part.pages} pages
      </p>
      <p className="text-sm text-gray-700 dark:text-gray-200 mb-4">
        Thank you so much for your interest! This handbook is free, and supporting it is
        completely optional. If you do choose to support it, thank you: I will keep doing my best
        to improve it and help you learn more.
      </p>

      <div className="grid grid-cols-2 gap-3 mb-3" role="radiogroup" aria-label="Optional support">
        {options.map((option) => (
          <button
            key={option.key}
            type="button"
            role="radio"
            aria-checked={choice === option.key}
            disabled={opening}
            onClick={() => choose(option.key)}
            className={`${optionClass(choice === option.key)} ${optionDisabled}`}
          >
            {option.label}
          </button>
        ))}
      </div>

      {choice === 'custom' && (
        <div className="mb-3">
          <label htmlFor="support-amount" className="sr-only">Your amount in {currencySymbol}</label>
          <div className={`flex items-center rounded-lg border bg-white dark:bg-gray-900 focus-within:ring-2 focus-within:ring-gray-800 dark:focus-within:ring-white ${typed !== '' && amount === null
            ? 'border-red-600 dark:border-red-400'
            : 'border-gray-300 dark:border-gray-500'}`}
          >
            <span aria-hidden="true" className="pl-4 pr-1 font-semibold text-gray-500 dark:text-gray-400">{currencySymbol}</span>
            <input
              id="support-amount"
              ref={amountRef}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="Amount"
              value={typed}
              readOnly={opening}
              aria-invalid={typed !== '' && amount === null}
              aria-describedby="support-hint"
              onChange={(event) => {
                setTyped(event.target.value.replace(/\D/g, '').slice(0, 6));
                setProblem(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  payCustom();
                }
              }}
              // 16px text: anything smaller makes iOS zoom the page when the box is focused.
              className="w-full min-w-0 rounded-r-lg bg-transparent py-3 pr-4 text-base font-semibold text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 outline-none"
            />
          </div>
        </div>
      )}

      <p id="support-hint" aria-live="polite" className={`text-xs mb-6 ${choice === 'custom' && typed !== '' && amount === null
        ? 'text-red-700 dark:text-red-300'
        : 'text-gray-500 dark:text-gray-400'}`}
      >
        {chosen ? chosen.hint : `Choose an amount to download. ${currencySymbol}0 is perfectly fine.`}
      </p>
      {problem && (
        <p role="alert" className="-mt-4 mb-6 rounded-lg bg-red-50 dark:bg-red-900/30 px-3 py-2 text-sm text-red-800 dark:text-red-200">
          {problem} Or choose {currencySymbol}0 to download for free.
        </p>
      )}

      {!chosen && (
        <button type="button" disabled className={disabledAction}>Download</button>
      )}
      {chosen && chosen.key === 'free' && (
        <a href={href} download={part.file} onClick={onClose} className={primaryAction}>Download</a>
      )}
      {chosen && chosen.url && (
        <a href={withReference(chosen.url, reference)} rel="noreferrer" onClick={onPay} className={primaryAction}>Support and download</a>
      )}
      {chosen && chosen.key === 'custom' && (
        <button
          type="button"
          disabled={amount === null || opening}
          onClick={payCustom}
          className={amount === null || opening ? disabledAction : primaryAction}
        >
          {opening ? 'Opening Stripe…' : 'Support and download'}
        </button>
      )}
      <button type="button" onClick={onClose} className={quietAction}>
        Cancel
      </button>
    </Modal>
  );
};

// Shown on the way back from checkout. The part chosen before paying is already downloading.
const ThanksDialog = ({ part, href, onClose }) => (
  <Modal titleId="thanks-dialog-title" onClose={onClose}>
    <h2 id="thanks-dialog-title" className="text-xl font-semibold mb-2 dark:text-white">
      Thank you for your support
    </h2>
    <p className="text-gray-600 dark:text-gray-300 mb-4">
      Thank you so much. It means a lot, and I will keep doing my best to improve this handbook
      and help you learn more.
    </p>
    {part ? (
      <>
        <p className="text-gray-800 dark:text-gray-100 mb-4">
          Part {partNumber(part)} · {part.title} is downloading now.
        </p>
        <a href={href} download={part.file} className={primaryAction}>
          Download Part {partNumber(part)}
        </a>
        <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
          Use this button if the download did not start by itself.
        </p>
      </>
    ) : (
      <p className="text-gray-800 dark:text-gray-100">Every released part is ready to download on this page.</p>
    )}
    <p className="mt-4 text-sm text-gray-600 dark:text-gray-300">
      From now on, downloads on this device start straight away.
    </p>
    <button type="button" onClick={onClose} className={quietAction}>
      Close
    </button>
  </Modal>
);

const HandbookPage = () => {
  const { slug } = useParams();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const [downloading, setDownloading] = useState(null);
  const closeDialog = useCallback(() => setDownloading(null), []);
  const [thanks, setThanks] = useState(null);
  const closeThanks = useCallback(() => setThanks(null), []);
  const handledReturn = useRef(false);
  const [expanded, setExpanded] = useState(() => new Set());
  const toggle = (number) => setExpanded((current) => {
    const next = new Set(current);
    if (!next.delete(number)) next.add(number);
    return next;
  });
  const handbook = handbooks.find((entry) => entry.slug === slug);
  const hasEnglish = Boolean(handbook && handbook.book.parts.some((part) => part.en));
  const [language, setLanguage] = useState(() => (hasEnglish && readLanguage(slug) === 'en' ? 'en' : 'zh-HK'));
  const chooseLanguage = (code) => {
    setLanguage(code);
    rememberLanguage(slug, code);
  };
  // Stripe sends a supporter back here with ?thanks=1 once the payment has gone through.
  const returned = new URLSearchParams(search).get('thanks') === '1';

  useEffect(() => {
    if (!returned) {
      handledReturn.current = false;
      return;
    }
    if (handledReturn.current || !handbook) return;
    handledReturn.current = true;
    markSupported(slug);
    const number = takePendingDownload(slug);
    const found = [handbook.book.intro, ...releasedParts(handbook.book)]
      .find((entry) => entry && entry.number === number);
    const part = found ? inLanguage(found, language) : null;
    setThanks({ part });
    if (part) startDownload(pdfUrl(handbook.book, part), part.file);
    // Drop ?thanks=1 so a reload or a shared link does not thank or download again.
    navigate(pathname, { replace: true });
  }, [returned, handbook, slug, pathname, navigate, language]);

  if (!handbook) return <Navigate to="/handbook" replace />;

  const { book, titleLines, lang, summary, goal, access } = handbook;
  const supported = hasSupported(slug);
  const { currencySymbol } = supportLinks;
  // A tier that does not point at Stripe's hosted checkout is never offered.
  const tiers = supportLinks.handbookTiers.filter((option) => isStripeCheckoutUrl(option.url));
  // "Customise" only ever asks the site's own checkout endpoint.
  const custom = supportLinks.handbookCustom && isHandbookCheckout(supportLinks.handbookCustom.checkout)
    ? supportLinks.handbookCustom
    : null;
  // With no way to pay there is nothing to ask, so the pop-up is skipped.
  const offersSupport = tiers.length > 0 || custom !== null;
  const fileUrl = (part) => pdfUrl(book, part);
  const released = releasedParts(book);
  // The intro booklet (cover, preface, how to use) is listed first as Part 00.
  const listed = book.intro ? [book.intro, ...book.parts] : book.parts;
  const upcoming = book.parts.filter((part) => !part.released);
  const checkedDate = new Date(`${book.checked}T00:00:00Z`)
    .toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

  const stats = [
    [book.stats.parts, 'parts'],
    [book.stats.topics, 'topics'],
    [book.stats.diagrams, 'diagrams'],
    [book.stats.questions, 'interview Q&As', 'Q&As'],
  ];
  const availability = `${partRange(released)} ${released.length === 1 ? 'is' : 'are'} available now`
    + `${upcoming.length > 0 ? `, and ${partRange(upcoming)} ${upcoming.length === 1 ? 'is' : 'are'} coming soon` : ''}.`;
  const downloadClass = 'inline-flex shrink-0 items-center justify-center rounded-lg px-3 md:px-5 py-2 text-sm md:text-base font-semibold text-white bg-gray-800 hover:bg-gray-900 dark:text-gray-900 dark:bg-white dark:hover:bg-gray-200 transition-colors';

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 md:py-20">
      <p className="mb-3 md:mb-6 text-sm">
        <Link to="/handbook" className="text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white">← All handbooks</Link>
      </p>

      {/* Kept short on a phone so the downloads sit on the first screen. */}
      <header className="md:text-center mb-4 md:mb-10">
        <p className="text-xs md:text-sm font-semibold tracking-widest uppercase text-gray-500 dark:text-gray-400 mb-1 md:mb-3">
          {access === 'free' ? 'Free handbook' : 'Handbook'}
        </p>
        <h1 lang={lang} className="text-2xl md:text-5xl font-bold mb-2 md:mb-5 dark:text-white">
          {titleLines.map((line) => <span key={line} className="inline-block">{line}</span>)}
        </h1>
        <p lang={lang} style={{ textWrap: 'balance' }} className="text-base md:text-2xl text-gray-800 dark:text-gray-100">
          <span className="font-semibold">{goal.label}</span>：{goal.lead}
        </p>
        <p lang={lang} className="hidden md:block mt-3 text-lg text-gray-600 dark:text-gray-300">{goal.text}</p>
      </header>

      <dl className="grid grid-cols-4 gap-2 md:gap-4 mb-5 md:mb-4">
        {stats.map(([value, label, shortLabel]) => (
          <div key={label} className="rounded-lg md:rounded-xl bg-white dark:bg-gray-700 shadow px-1 py-2 md:p-4 text-center">
            <dd className="text-lg md:text-3xl font-bold dark:text-white">{value}</dd>
            <dt className="text-xs md:text-sm text-gray-600 dark:text-gray-300">
              <span className="md:hidden">{shortLabel || label}</span>
              <span className="hidden md:inline">{label}</span>
            </dt>
          </div>
        ))}
      </dl>
      <p className="hidden md:block text-center text-gray-600 dark:text-gray-300 mb-10">
        {availability} Each part is a separate PDF booklet, and topic page numbers refer to that booklet.
      </p>

      <section aria-labelledby="handbook-contents" className="mb-8 md:mb-10">
        <h2 id="handbook-contents" className="text-xl md:text-2xl font-semibold mb-1 md:mb-2 dark:text-white">Contents</h2>
        <p className="text-sm md:text-base text-gray-600 dark:text-gray-300 mb-3 md:mb-4">
          <span className="md:hidden">{availability} </span>
          <span className="hidden md:inline">Every part and the topics it covers. Select a topic to open its PDF at that page. </span>
          {supported
            ? 'Thank you for supporting this handbook. Downloads start straight away.'
            : 'Downloads are free, and a contribution is optional and one-off.'}
        </p>
        {hasEnglish && (
          <div className="flex flex-wrap items-center gap-2 md:gap-3 mb-4">
            <span id="pdf-language-label" className="text-sm text-gray-600 dark:text-gray-300">PDF language</span>
            <div role="radiogroup" aria-labelledby="pdf-language-label" className="inline-flex rounded-lg border border-gray-300 dark:border-gray-500 overflow-hidden">
              {LANGUAGES.map((entry) => (
                <button
                  key={entry.code}
                  type="button"
                  role="radio"
                  lang={entry.code}
                  aria-checked={language === entry.code}
                  onClick={() => chooseLanguage(entry.code)}
                  className={`px-3 md:px-4 py-1.5 text-sm font-semibold transition-colors ${language === entry.code
                    ? 'bg-gray-800 text-white dark:bg-white dark:text-gray-900'
                    : 'text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'}`}
                >
                  {entry.label}
                </button>
              ))}
            </div>
          </div>
        )}
        <ol className="space-y-3 md:space-y-4">
          {listed.map((source) => {
            const part = inLanguage(source, language);
            const open = expanded.has(part.number);
            const detailsId = `part-${part.number}-details`;
            return (
              <li
                key={part.number}
                data-part={part.number}
                className={`rounded-xl md:rounded-2xl shadow p-4 md:p-6 ${part.released ? 'bg-white dark:bg-gray-700' : 'bg-gray-50 dark:bg-gray-800'}`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className={`text-base md:text-lg font-semibold leading-snug ${part.released ? 'dark:text-white' : 'text-gray-600 dark:text-gray-300'}`}>
                      <span className="font-mono text-sm text-gray-500 dark:text-gray-400 mr-2 md:mr-3">{partNumber(part)}</span>
                      {part.title}
                    </h3>
                    <p className="text-xs md:text-sm text-gray-600 dark:text-gray-300">
                      {part.topics.length} {part.number === 0 ? 'sections' : 'topics'} · {part.pages} pages
                    </p>
                  </div>
                  {!part.released && (
                    <span className="shrink-0 rounded-full border border-gray-300 dark:border-gray-500 px-3 md:px-4 py-1 text-xs md:text-sm font-medium text-gray-600 dark:text-gray-300">
                      Coming soon
                    </span>
                  )}
                  {part.released && offersSupport && !supported && (
                    <button type="button" onClick={() => setDownloading(source)} className={downloadClass} aria-label={`Download Part ${partNumber(part)}: ${part.title}`}>
                      Download PDF
                    </button>
                  )}
                  {part.released && (!offersSupport || supported) && (
                    <a href={fileUrl(part)} download={part.file} className={downloadClass} aria-label={`Download Part ${partNumber(part)}: ${part.title}`}>
                      Download PDF
                    </a>
                  )}
                </div>

                {/* On a phone the topics are tucked away until asked for; on wider screens they always show. */}
                <button
                  type="button"
                  onClick={() => toggle(part.number)}
                  aria-expanded={open}
                  aria-controls={detailsId}
                  className="md:hidden mt-2 text-sm text-gray-600 dark:text-gray-300 underline underline-offset-2"
                >
                  {open ? 'Hide topics' : `What is inside (${part.topics.length} ${part.number === 0 ? 'sections' : 'topics'})`}
                </button>
                <div id={detailsId} className={`${open ? 'block' : 'hidden'} md:block mt-3`}>
                  <p lang={language === 'en' && part.en ? 'en' : lang} className={`text-sm mb-3 ${part.released ? 'text-gray-700 dark:text-gray-200' : 'text-gray-500 dark:text-gray-400'}`}>
                    {part.intro}
                  </p>
                  <TopicList
                    topics={part.topics}
                    pages={part.topicPages}
                    href={part.released ? fileUrl(part) : undefined}
                    muted={!part.released}
                    lang={language === 'en' && source.en ? 'en' : lang}
                  />
                </div>
              </li>
            );
          })}
        </ol>
        {!offersSupport && (
          <p className="mt-4 text-sm text-gray-600 dark:text-gray-300">
            Want to say thanks?{' '}
            <a href={supportLinks.buyMeACoffee} target="_blank" rel="noopener noreferrer" className="text-gray-700 dark:text-gray-200 underline">
              Buy me a coffee
            </a>.
          </p>
        )}
      </section>

      <section aria-labelledby="handbook-about" className="text-gray-700 dark:text-gray-200">
        <h2 id="handbook-about" className="text-xl md:text-2xl font-semibold mb-3 dark:text-white">About this handbook</h2>
        <p lang={lang} className="md:hidden mb-3">{goal.text}</p>
        <p className="mb-3">{summary}</p>
        <p className="mb-2">Each topic gives you:</p>
        <ul className="list-disc pl-6 space-y-2">
          <li>The concept, a diagram, the key points and how the industry actually uses it.</li>
          <li>Common mistakes, with what goes wrong and what to do instead.</li>
          <li>Interview questions, each with a short answer and an in-depth one.</li>
        </ul>
        <p className="mt-4 text-sm text-gray-600 dark:text-gray-300">
          Model names, prices and regulation dates were last checked on {checkedDate}. They change quickly, so confirm them against official documentation before relying on them.
        </p>
      </section>

      {downloading && (
        <DownloadDialog
          part={inLanguage(downloading, language)}
          language={language === 'en' && downloading.en ? 'en' : 'zh-HK'}
          href={fileUrl(inLanguage(downloading, language))}
          reference={`${slug}__p${partNumber(downloading)}__${language === 'en' && downloading.en ? 'en' : 'zh'}`}
          tiers={tiers}
          custom={custom}
          currencySymbol={currencySymbol}
          onPay={() => rememberPendingDownload(slug, downloading.number)}
          onClose={closeDialog}
        />
      )}
      {thanks && (
        <ThanksDialog
          part={thanks.part}
          href={thanks.part ? fileUrl(thanks.part) : undefined}
          onClose={closeThanks}
        />
      )}
    </div>
  );
};

export default HandbookPage;
