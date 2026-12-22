// "2026-12-22" as "22 December 2026", whatever the reader's time zone.
export const formatNoteDate = (date) => new Date(`${date}T00:00:00Z`)
  .toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
