// Giving (or taking back) a discount on unpaid orders: one order, or everything on a table's bill.
import { z } from 'zod';
import { LEAST_TO_PAY, discountPaise, shareDiscount, withDiscount } from '../../../shared/discount.js';
import { record } from './audit.js';
import { conflict, HttpError } from './errors.js';
import { toRupees } from './money.js';
import { closeOpenQrs } from './onlinePayments.js';
import { settleOpenAttempts } from './reconcile.js';

/** `{ type: 'amount', value: 50 }` (rupees) or `{ type: 'percent', value: 10 }`. */
export const discountSchema = z
  .object({ type: z.enum(['amount', 'percent']), value: z.number().positive('Enter a discount above zero').max(10_000_000) })
  .refine((d) => d.type !== 'percent' || d.value < 100, { message: 'A percentage must be below 100', path: ['value'] });

// A diner who opened a payment page this recently may be paying the old amount right now.
const PAYING_NOW_MINUTES = 15;

/** Before anything changes: if one of these orders has just been paid online, say so instead. */
export async function checkNotPaidOnline(db, orderIds) {
  let arrived = false;
  for (const id of orderIds) if (await settleOpenAttempts(db, id)) arrived = true;
  if (arrived) throw conflict('PAID_ONLINE', 'This has just been paid online, so the bill cannot change. Open it again to see what is left.');
}

/**
 * Inside the transaction `t`, on orders already locked: sets the discount `wanted` over all of them together (null takes it off).
 * `actor` is who did it, for the record.
 */
export async function applyDiscount(t, orders, wanted, { vendorId, actor }) {
  for (const o of orders) {
    if (o.status === 'cancelled') throw conflict('ORDER_CANCELLED', 'This order was cancelled.');
    if (o.payment_status !== 'unpaid') throw conflict('ALREADY_PAID', 'A discount can only be given before the payment.');
  }
  const paying = await t.query(
    `SELECT 1 FROM payments WHERE order_id = ANY($1::bigint[]) AND status = 'created' AND provider <> 'cash' AND created_at > now() - make_interval(mins => $2) LIMIT 1`,
    [orders.map((o) => o.id), PAYING_NOW_MINUTES],
  );
  if (paying.rowCount) {
    throw conflict('PAYMENT_IN_PROGRESS', `An online payment page was opened for this bill in the last ${PAYING_NOW_MINUTES} minutes. Try again a little later.`);
  }

  const subtotals = orders.map((o) => o.subtotal_paise);
  const dishes = subtotals.reduce((n, s) => n + s, 0);
  const paise = wanted ? discountPaise(dishes, wanted) : 0;
  if (wanted && paise <= 0) throw new HttpError(400, 'VALIDATION_ERROR', 'value: This discount comes to nothing');
  if (paise > dishes - LEAST_TO_PAY) {
    throw new HttpError(400, 'DISCOUNT_TOO_BIG', `The discount must leave at least Rs ${toRupees(LEAST_TO_PAY)} of the dishes to pay.`);
  }
  const parts = shareDiscount(paise, subtotals);
  for (const [i, o] of orders.entries()) {
    const next = withDiscount(o, parts[i]);
    if (next.discount_paise === o.discount_paise) continue;
    await t.query(`UPDATE orders SET discount_paise = $2, discount_tax_paise = $3, tax_paise = $4, total_paise = $5 WHERE id = $1`, [
      o.id,
      next.discount_paise,
      next.discount_tax_paise,
      next.tax_paise,
      next.total_paise,
    ]);
    await record(t, wanted ? 'order.discount' : 'order.discount_removed', {
      vendorId,
      orderId: o.id,
      actor,
      detail: { number: o.order_no, discount: toRupees(next.discount_paise), was: toRupees(o.discount_paise), ...(wanted?.type === 'percent' && { percent: wanted.value }) },
    });
  }
}

/** After the change: a QR code made for the old amount is closed. */
export async function closeOldQrs(db, orderIds) {
  for (const id of orderIds) await closeOpenQrs(db, id);
}
