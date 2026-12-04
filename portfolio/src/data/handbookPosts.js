// Lookups over the handbook data (handbook.js): the flat post list, neighbours,
// site paths, content fragment URLs and the payment reference sent to Stripe.

// Preface first, then every topic in book order. The preface counts as part 0.
export function allPosts(book) {
  const posts = [{ ...book.preface, part: 0 }];
  book.parts.forEach((part) => {
    part.topics.forEach((topic) => posts.push({ ...topic, part: part.number }));
  });
  return posts;
}

export function findPost(book, slug) {
  if (typeof slug !== 'string' || !slug) return null;
  const wanted = slug.toLowerCase();
  return allPosts(book).find((post) => post.slug === wanted) || null;
}

export function neighbours(book, slug) {
  const posts = allPosts(book);
  const at = posts.findIndex((post) => post.slug === String(slug).toLowerCase());
  if (at === -1) return { previous: null, next: null };
  return { previous: posts[at - 1] || null, next: posts[at + 1] || null };
}

// zh is the default language and has no suffix.
export function postPath(handbookSlug, postSlug, lang) {
  const base = `/handbook/${handbookSlug}/${postSlug}`;
  return lang === 'en' ? `${base}/en` : base;
}

export function fragmentUrl(book, post, lang) {
  return `${book.contentPath}${post.slug}.${lang}.html?v=${post[lang].hash}`;
}

// ai-engineer__t03-1__en for topic 3.1; the preface (number "0") is t00-0; no post is home.
export function paymentReference(handbookSlug, post, lang) {
  if (!post) return `${handbookSlug}__home__${lang}`;
  const [part, index = '0'] = String(post.number).split('.');
  return `${handbookSlug}__t${part.padStart(2, '0')}-${index}__${lang}`;
}
