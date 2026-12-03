// QR stickers on A4 pages, to cut out: many small ones for a theatre's seats, fewer and larger ones for a building's offices.
import { escapeHtml, printPage } from './print.js';
import { isOffice, ONLY_WING } from '../../../shared/venue.js';

export const STICKERS_PER_PAGE = 24; // a theatre's: 4 across and 6 down

const LAYOUTS = {
  seat: { across: 4, down: 6, width: 48, height: 46.5, pad: '8mm 9mm', qr: 29, name: 9, number: 17, hint: 8 },
  office: { across: 2, down: 4, width: 95, height: 69, pad: '10mm 10mm', qr: 42, name: 13, number: 26, hint: 11 },
};

const layoutOf = (venueType) => LAYOUTS[isOffice(venueType) ? 'office' : 'seat'];

export const stickersPerPage = (venueType) => layoutOf(venueType).across * layoutOf(venueType).down;

/** The small line under a number: the screen or wing, unless the building has only one wing (then there is nothing to tell apart). */
export const stickerHint = (area) => (area === ONLY_WING ? 'Scan to order' : `${area} · Scan to order`);

/** `seats` are rows of /api/admin/tables/qr-sheet: { number, area, svg }. */
export function stickerSheetDocument(seats, { name = '', venueType = 'theatre' } = {}) {
  const layout = layoutOf(venueType);
  const perPage = layout.across * layout.down;
  const title = isOffice(venueType) ? 'Office stickers' : 'Seat stickers';
  const sticker = (seat) => `<div class="sticker">
<p class="name">${escapeHtml(name)}</p>
<img alt="" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(seat.svg)}">
<p class="seat">${escapeHtml(seat.number)}</p>
<p class="hint">${escapeHtml(stickerHint(seat.area))}</p>
</div>`;
  const pages = [];
  for (let at = 0; at < seats.length; at += perPage) pages.push(seats.slice(at, at + perPage));
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>
@page { size: A4; margin: 0; }
* { box-sizing: border-box; margin: 0; padding: 0; }
body { color: #000; background: #fff; font: 12px/1.2 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
.page { display: grid; grid-template-columns: repeat(${layout.across}, ${layout.width}mm); grid-template-rows: repeat(${layout.down}, ${layout.height}mm); width: 210mm; height: 296mm; padding: ${layout.pad}; overflow: hidden; }
.page + .page { break-before: page; page-break-before: always; }
.sticker { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.7mm; overflow: hidden; border: 0.2mm dashed #999; text-align: center; }
.name { max-width: ${layout.width - 4}mm; overflow: hidden; font-size: ${layout.name}px; font-weight: 700; white-space: nowrap; text-overflow: ellipsis; }
.sticker img { width: ${layout.qr}mm; height: ${layout.qr}mm; }
.seat { font-size: ${layout.number}px; font-weight: 800; }
.hint { max-width: ${layout.width - 4}mm; overflow: hidden; font-size: ${layout.hint}px; white-space: nowrap; text-overflow: ellipsis; }
</style></head><body>${pages.map((page) => `<section class="page">${page.map(sticker).join('')}</section>`).join('')}</body></html>`;
}

/** Opens the device's print window with the sticker pages. */
export const printStickers = (seats, options) =>
  seats.length > 0 && printPage(stickerSheetDocument(seats, options), isOffice(options?.venueType) ? 'Office stickers' : 'Seat stickers', { sheet: true });
