import handbooks from '../data/handbooks';
import { findPost } from '../data/handbookPosts';

// A handbook post address: /handbook/<slug>/<post>, or /handbook/<slug>/<post>/en.
export const HANDBOOK_POST_PATH = /^\/handbook\/([^/]+)\/([^/]+)(\/en)?\/?$/i;

// The title and description of a handbook post, or null for any other path.
// The preface has no topic number, so its title starts with its name.
// Kept out of Seo.js, which is in the main bundle: this module brings the whole handbook
// contents with it, so Seo loads it only on a handbook post.
export function seoForHandbookPath(path) {
  const match = HANDBOOK_POST_PATH.exec(path);
  if (!match) return null;
  const slug = match[1].toLowerCase();
  const handbook = handbooks.find((entry) => entry.slug === slug);
  const post = handbook && findPost(handbook.book, match[2]);
  if (!post) return null;
  const entry = post[match[3] ? 'en' : 'zh'];
  const heading = post.part === 0 ? entry.title : `${post.number} ${entry.title}`;
  return { title: `${heading} | ${handbook.name}`, description: entry.summary };
}
