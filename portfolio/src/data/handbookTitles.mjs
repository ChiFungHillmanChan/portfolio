// The page title of a handbook post. Shared by the browser (components/handbookSeo.js) and the
// static link-preview pages written after the build (scripts/prerender-handbook.mjs), so a link
// pasted into a chat shows the same title as the open tab. Plain ESM with no imports: Node reads
// it directly, without the CRA build.

// The post's own heading, e.g. "3.1 Function Calling and Tool Use". The preface (part 0) has no
// topic number, so its heading is just its name.
export function postHeading(post, lang) {
  const { title } = post[lang];
  return post.part === 0 ? title : `${post.number} ${title}`;
}

export function postTitle(post, lang, handbookName) {
  return `${postHeading(post, lang)} | ${handbookName}`;
}
