// Printing a small document of its own (a slip, a bill) through the browser, so any printer set up on the device works.

export const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const PAPER_KEY = 'mezmitra_receipt_paper';
export const PAPER_WIDTHS = [80, 58]; // the two common receipt rolls, in millimetres

export function readPaperWidth() {
  try {
    return localStorage.getItem(PAPER_KEY) === '58' ? 58 : 80;
  } catch {
    return 80;
  }
}

export function writePaperWidth(width) {
  try {
    localStorage.setItem(PAPER_KEY, String(width));
  } catch {
    /* private mode: the choice just lasts until the page is closed */
  }
}

/**
 * Makes the printed page only as long as what is on it, so a short slip does not come out on a long, mostly empty sheet. Each
 * <article> is a page of its own (the longest decides the length); without any, the whole body is the page.
 */
export function fitPage(page, width) {
  const parts = [...page.querySelectorAll('article')];
  const height = Math.max(...(parts.length ? parts : [page.body]).map((part) => part.getBoundingClientRect().height));
  if (!(height > 0)) return null; // nothing measured: leave the paper to the print window
  const length = Math.ceil((height * 25.4) / 96) + 2; // CSS pixels to millimetres, with a hair to spare
  const style = page.createElement('style');
  style.textContent = `@page { size: ${width}mm ${length}mm; margin: 0; }`;
  page.head.appendChild(style);
  return length;
}

/**
 * Opens the device's print window for a complete HTML page, written into a hidden frame so the screen stays as it is. A `sheet`
 * is a document that sets its own full-size pages (stickers on A4); anything else is a slip on the receipt paper.
 */
export function printPage(html, title, { sheet = false } = {}) {
  if (typeof document === 'undefined') return false;
  const width = sheet ? 210 : readPaperWidth();
  const frame = document.createElement('iframe');
  frame.title = title;
  frame.setAttribute('aria-hidden', 'true');
  // Off the screen, but as wide as the paper, so the text is laid out (and can be measured) the way it will print.
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}mm;height:10px;border:0`;
  document.body.appendChild(frame);
  const page = frame.contentDocument;
  page.open();
  page.write(html);
  page.close();
  const view = frame.contentWindow;
  view.addEventListener('afterprint', () => setTimeout(() => frame.remove(), 1000), { once: true });
  const open = () => {
    if (!sheet) fitPage(page, width);
    view.focus();
    view.print();
  };
  // A sheet can hold hundreds of pictures: print once they are all drawn.
  if (sheet) Promise.all([...page.images].map((image) => image.decode().catch(() => {}))).then(open);
  else setTimeout(open, 150);
  setTimeout(() => frame.remove(), 5 * 60_000); // in case the browser never says it has finished
  return true;
}
