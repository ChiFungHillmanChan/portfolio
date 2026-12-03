// What this browser remembers about supporting a handbook.
// Nothing here gates a download: every released part is free, so a made-up value
// only skips the optional contribution pop-up.
const RETURN_PATH = 'handbook-return-path';
const SUPPORTED = 'handbook-supported';
const RETURN_PATH_MS = 6 * 60 * 60 * 1000;

const read = (key) => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

const write = (key, value) => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage is unavailable (private browsing, blocked): the page still works without it.
  }
};

const remove = (key) => {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // As above.
  }
};

// Called just before leaving for checkout, so the home page can offer a way back to the post.
export function rememberReturnPath(slug, path, now = Date.now()) {
  write(RETURN_PATH, JSON.stringify({ slug, path, at: now }));
}

// A post path of this handbook: the handbook prefix, then lower-case letters, digits, "/" and "-" only.
const isHandbookPath = (slug, path) => {
  const prefix = `/handbook/${slug}/`;
  return (
    typeof path === 'string' &&
    path.startsWith(prefix) &&
    /^[a-z0-9/-]*$/.test(path.slice(prefix.length)) &&
    !path.includes('//') &&
    !path.includes('..')
  );
};

// The post the reader left for checkout, or null. It is forgotten once read.
export function takeReturnPath(slug, now = Date.now()) {
  const raw = read(RETURN_PATH);
  remove(RETURN_PATH);
  try {
    const saved = JSON.parse(raw);
    const age = now - saved.at;
    const fresh = saved.slug === slug && age >= 0 && age < RETURN_PATH_MS;
    return fresh && isHandbookPath(slug, saved.path) ? saved.path : null;
  } catch {
    return null;
  }
}

// Leaves the page for Stripe's checkout. Kept here so tests can stand in for the navigation.
export function goToCheckout(url) {
  window.location.assign(url);
}

export function markSupported(slug) {
  write(`${SUPPORTED}:${slug}`, '1');
}

export function hasSupported(slug) {
  return read(`${SUPPORTED}:${slug}`) === '1';
}

// The PDF language the reader picked last ('zh-HK' or 'en'). Kept so that the file chosen
// before checkout is the one delivered on the way back.
const LANGUAGE = 'handbook-language';

export function rememberLanguage(slug, language) {
  write(`${LANGUAGE}:${slug}`, language);
}

export function readLanguage(slug) {
  return read(`${LANGUAGE}:${slug}`);
}
