// ═══════════════════════════════════════════════════════════
// ARCHIVE PAGE — which archived leads are drawn: the search looks at all of them, the screen gets a page
// ═══════════════════════════════════════════════════════════
// Import-free so node can test it (scripts/test-archive-page.mjs).
//
// The archive grows for ever. Drawing every line on every redraw froze the page (Jan 2027: 6,000 lines, each with a
// dropdown), so only a page is drawn and "Show more" adds the next one.

export const ARCHIVE_PAGE = 100;

/** Does a line match what was typed? Every word has to be somewhere on its line. also(d): what the screen shows besides its own fields. */
export function archiveMatches(d, search, also = () => '') {
  const words = String(search || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [d.company, d.contact, d.email, d.clientName, d.stage, d.archiveStatus, also(d)].map(v => String(v || '').toLowerCase()).join(' ');
  return words.every(w => text.includes(w));
}

/** { rows: the lines to draw, total: how many match, more: how many the next "Show more" adds } */
export function archivePage(list, search, shown, also) {
  const hits = (list || []).filter(d => archiveMatches(d, search, also));
  const limit = Math.max(ARCHIVE_PAGE, Number(shown) || 0);
  return { rows: hits.slice(0, limit), total: hits.length, more: Math.min(ARCHIVE_PAGE, Math.max(0, hits.length - limit)) };
}

/** The line under the table: what is on screen, and the button for more. */
export function archiveMoreHtml({ rows, total, more }) {
  if (!more) return '';
  return `<div style="padding:12px;text-align:center;font-size:12px;color:var(--text-muted)">Showing ${rows.length} of ${total}. Search or filter to find a lead, or
    <button class="btn btn-ghost" data-action="archiveShowMore" style="font-size:12px;padding:4px 12px;margin-left:4px">Show ${more} more</button></div>`;
}
