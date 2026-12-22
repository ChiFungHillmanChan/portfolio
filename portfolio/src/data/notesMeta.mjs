// Addresses and page titles of the field notes. Shared by the browser and by the static
// link-preview pages written after the build (scripts/prerender-handbook.mjs), like
// handbookTitles.mjs. Plain ESM with no imports: Node reads it directly.

// zh is the default language and has no suffix.
export function notePath(slug, lang) {
  return lang === 'en' ? `/notes/${slug}/en` : `/notes/${slug}`;
}

export function noteTitle(note, lang) {
  return `${note[lang].title} | Hillman Chan`;
}
