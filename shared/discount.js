// A discount on a bill, in paise. The server records it and the admin shows what it will do before it is given, with the same sums.

/** What is left to pay must be at least this much: an online payment cannot be smaller. */
export const LEAST_TO_PAY = 100;

/** The paise that "₹50 off" or "10% off" take from dishes worth `subtotal` paise. */
export const discountPaise = (subtotal, { type, value }) => Math.round(type === 'percent' ? (subtotal * value) / 100 : value * 100);

/**
 * An order's figures with `paise` taken off its dishes. Tax is charged on what is left, in the proportion it was charged on the full
 * bill (the business may have changed its rate since). `discount_tax_paise` remembers the tax taken off, so that changing or removing
 * the discount starts again from the full bill and nothing drifts by rounding.
 */
export function withDiscount({ subtotal_paise: subtotal, tax_paise: tax, discount_tax_paise: taken = 0 }, paise) {
  const full = tax + taken;
  const left = subtotal ? Math.round((full * (subtotal - paise)) / subtotal) : 0;
  return { discount_paise: paise, discount_tax_paise: full - left, tax_paise: left, total_paise: subtotal - paise + left };
}

/** `paise` split over several orders in proportion to their dishes; the parts add up to it exactly. */
export function shareDiscount(paise, subtotals) {
  const all = subtotals.reduce((n, s) => n + s, 0);
  const parts = subtotals.map((s) => (all ? Math.floor((paise * s) / all) : 0));
  let left = paise - parts.reduce((n, p) => n + p, 0);
  for (let i = 0; left > 0 && i < parts.length; i += 1) {
    if (parts[i] < subtotals[i]) {
      parts[i] += 1;
      left -= 1;
    }
  }
  return parts;
}
