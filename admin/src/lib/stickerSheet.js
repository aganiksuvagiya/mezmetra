// Seat stickers: many small QR codes on A4 pages, to cut out and stick on the seats.
import { escapeHtml, printPage } from './print.js';

export const STICKERS_PER_PAGE = 24; // 4 across and 6 down

/** `seats` are rows of /api/admin/tables/qr-sheet: { number, area, svg }. */
export function stickerSheetDocument(seats, { name = '' } = {}) {
  const sticker = (seat) => `<div class="sticker">
<p class="name">${escapeHtml(name)}</p>
<img alt="" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(seat.svg)}">
<p class="seat">${escapeHtml(seat.number)}</p>
<p class="hint">${escapeHtml(seat.area)} · Scan to order</p>
</div>`;
  const pages = [];
  for (let at = 0; at < seats.length; at += STICKERS_PER_PAGE) pages.push(seats.slice(at, at + STICKERS_PER_PAGE));
  return `<!doctype html><html><head><meta charset="utf-8"><title>Seat stickers</title><style>
@page { size: A4; margin: 0; }
* { box-sizing: border-box; margin: 0; padding: 0; }
body { color: #000; background: #fff; font: 12px/1.2 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
.page { display: grid; grid-template-columns: repeat(4, 48mm); grid-template-rows: repeat(6, 46.5mm); width: 210mm; height: 296mm; padding: 8mm 9mm; overflow: hidden; }
.page + .page { break-before: page; page-break-before: always; }
.sticker { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.7mm; overflow: hidden; border: 0.2mm dashed #999; text-align: center; }
.name { max-width: 44mm; overflow: hidden; font-size: 9px; font-weight: 700; white-space: nowrap; text-overflow: ellipsis; }
.sticker img { width: 29mm; height: 29mm; }
.seat { font-size: 17px; font-weight: 800; }
.hint { max-width: 44mm; overflow: hidden; font-size: 8px; white-space: nowrap; text-overflow: ellipsis; }
</style></head><body>${pages.map((page) => `<section class="page">${page.map(sticker).join('')}</section>`).join('')}</body></html>`;
}

/** Opens the device's print window with the sticker pages. */
export const printStickers = (seats, options) => seats.length > 0 && printPage(stickerSheetDocument(seats, options), 'Seat stickers', { sheet: true });
