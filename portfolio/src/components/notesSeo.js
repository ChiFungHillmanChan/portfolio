import notes from '../data/notes.json';
import { noteTitle } from '../data/notesMeta.mjs';

// A field note address: /notes/<slug>, or /notes/<slug>/en.
const NOTE_PATH = /^\/notes\/([^/]+)(\/en)?\/?$/i;

// The title and description of a field note, or null for any other path. Kept out of Seo.js,
// which is in the main bundle, because this module brings every note's text with it.
export function seoForNotePath(path) {
  const match = NOTE_PATH.exec(path);
  const note = match && notes.find(({ slug }) => slug === match[1].toLowerCase());
  if (!note) return null;
  const lang = match[2] ? 'en' : 'zh';
  return { title: noteTitle(note, lang), description: note[lang].summary, image: note.image };
}
