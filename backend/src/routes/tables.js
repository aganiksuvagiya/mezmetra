import { randomInt } from 'node:crypto';
import { Router } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { config } from '../config.js';
import { record } from '../lib/audit.js';
import { applyDiscount, checkNotPaidOnline, closeOldQrs, discountSchema } from '../lib/discounts.js';
import { HttpError, conflict, notFound, parse } from '../lib/errors.js';
import { closeOpenQrs } from '../lib/onlinePayments.js';
import { forgetAll } from '../lib/rateLimit.js';
import { settleOpenAttempts } from '../lib/reconcile.js';
import { inKitchen } from '../lib/orderState.js';
import { isOffice, isTheatre, officeNumber, ONLY_WING } from '../../../shared/venue.js';
import { loadOrderItems, tableOut } from '../lib/serialize.js';
import { toRupees } from '../lib/money.js';

const fields = {
  number: z.string().trim().min(1, 'Enter a table number').max(30),
  capacity: z.number().int().min(1, 'Capacity must be at least 1').max(100),
  area: z.string().trim().min(1).max(40),
  is_active: z.boolean(),
};
const createSchema = z.object({
  number: fields.number,
  capacity: fields.capacity,
  area: fields.area.default('Indoor'),
  is_active: fields.is_active.default(true),
});
const patchSchema = z.object(fields).partial();

// A theatre's seats are made a block at a time: every seat number of a run of rows, for one screen.
const MOST_SEATS_AT_ONCE = 600; // also the most stickers in one print
const rowLetter = z.string().trim().toUpperCase().regex(/^[A-Z]$/, 'Use one letter, like A');
const seatNo = z.number().int().min(1, 'Seat numbers start at 1').max(999);
const bulkSchema = z.object({
  area: z.string().trim().min(1, 'Name the screen').max(40),
  // Put before every seat number ("S1" gives S1-A1), so the same row and seat can exist in more than one screen.
  prefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{0,8}$/, 'Use up to 8 letters or digits').default(''),
  row_from: rowLetter,
  row_to: rowLetter,
  seat_from: seatNo,
  seat_to: seatNo,
});
// A building's offices are made a wing (or several wings) at a time: every office of a run of floors. Floor 0 is the ground floor.
const wingName = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,4}$/, 'Name each wing with up to 4 letters or digits, like A or T2');
const floorNo = z.number().int().min(0, 'Floors start at 0, the ground floor').max(99);
const officesSchema = z.object({
  // Empty for a building with one wing: its numbers then carry no wing letter.
  wings: z.array(wingName).max(12, 'Add at most 12 wings at a time').default([]),
  floor_from: floorNo,
  floor_to: floorNo,
  per_floor: z.number().int().min(1, 'A floor has at least 1 office').max(99),
});
const areaSchema = z.object({ area: z.string().trim().min(1).max(40) });
// Seats in the order people count them: F2 before F10.
const byNumber = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

const listSchema = z.object({
  area: z.string().trim().max(40).optional(),
  availability: z.enum(['available', 'occupied', 'maintenance']).optional(),
  q: z.string().trim().max(30).optional(),
});

const qrLink = (token) => `${config.customerAppUrl}/t/${token}`;
// The 4 digits printed on a table's card, from a cryptographic source.
const randomCode = () => String(randomInt(10_000)).padStart(4, '0');

// A table is "occupied" while it has an order that is still pending or accepted. Along with each table: how many such orders it
// has (new ones, and ones marked ready) and what it still has to pay.
const SELECT = `
  SELECT t.*, s.open_orders, s.new_orders, s.ready_orders, s.unpaid_paise, s.open_orders > 0 AS occupied
    FROM dining_tables t
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE o.status IN ('pending', 'accepted')) AS open_orders,
             count(*) FILTER (WHERE o.status = 'pending') AS new_orders,
             count(*) FILTER (WHERE o.status = 'accepted' AND o.ready_at IS NOT NULL) AS ready_orders,
             COALESCE(sum(o.total_paise) FILTER (WHERE o.payment_status = 'unpaid' AND o.status <> 'cancelled'), 0) AS unpaid_paise
        FROM orders o
       WHERE o.vendor_id = t.vendor_id AND o.table_id = t.id AND ${inKitchen('o')}
         -- only open orders are looked at (this matches the index orders_open_by_table_idx)
         AND (o.status IN ('pending', 'accepted') OR (o.payment_status = 'unpaid' AND o.status <> 'cancelled'))
    ) s ON true`;

export function tablesRouter(db) {
  const router = Router();

  router.get('/', async (req, res) => {
    const q = parse(listSchema, req.query);
    const where = ['t.vendor_id = $1'];
    const params = [req.vendorId];
    if (q.area) {
      params.push(q.area);
      where.push(`lower(t.area) = lower($${params.length})`);
    }
    if (q.q) {
      params.push(`%${q.q}%`);
      where.push(`t.number ILIKE $${params.length}`);
    }
    const { rows } = await db.query(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY t.number`, params);
    let tables = rows.map((r) => tableOut(r, qrLink(r.qr_token)));
    if (q.availability) tables = tables.filter((t) => t.availability === q.availability);

    const active = tables.filter((t) => t.is_active);
    const occupied = tables.filter((t) => t.availability === 'occupied');
    res.json({
      data: tables,
      meta: {
        total: tables.length,
        total_capacity: tables.reduce((n, t) => n + t.capacity, 0),
        active_tables: active.length,
        occupied_tables: occupied.length,
        // Share of active tables that currently have a live order.
        occupancy_percent: active.length ? Math.round((occupied.length / active.length) * 100) : 0,
      },
    });
  });

  router.get('/areas', async (req, res) => {
    const { rows } = await db.query(`SELECT DISTINCT area FROM dining_tables WHERE vendor_id = $1 ORDER BY area`, [req.vendorId]);
    res.json({ data: rows.map((r) => r.area) });
  });

  const assertTheatre = async (vendorId) => {
    const { rows } = await db.query(`SELECT venue_type FROM vendors WHERE id = $1`, [vendorId]);
    if (!isTheatre(rows[0]?.venue_type)) throw conflict('NOT_A_THEATRE', 'Seats are added in blocks for theatres only. Choose Theatre in Settings first.');
  };

  // Adds places a block at a time; the ones that exist already are left as they are.
  const addPlaces = async (vendorId, areas, numbers) => {
    const { rowCount } = await db.query(
      `INSERT INTO dining_tables (vendor_id, number, capacity, area, code)
       SELECT $1, s.number, 1, s.area, s.code FROM unnest($2::text[], $3::text[], $4::text[]) AS s(number, area, code)
       ON CONFLICT DO NOTHING`,
      [vendorId, numbers, areas, numbers.map(randomCode)],
    );
    return { created: rowCount, already_there: numbers.length - rowCount };
  };

  router.post('/bulk-offices', async (req, res) => {
    const body = parse(officesSchema, req.body);
    const { rows } = await db.query(`SELECT venue_type FROM vendors WHERE id = $1`, [req.vendorId]);
    if (!isOffice(rows[0]?.venue_type)) throw conflict('NOT_A_BUILDING', 'Offices are added in blocks for office buildings only. The type of business is set by MezMitra.');
    if (body.floor_to < body.floor_from) throw new HttpError(400, 'VALIDATION_ERROR', 'floor_to: The last floor comes before the first');
    const wings = [...new Set(body.wings)];
    const floors = body.floor_to - body.floor_from + 1;
    const wanted = Math.max(1, wings.length) * floors * body.per_floor;
    if (wanted > MOST_SEATS_AT_ONCE) {
      throw new HttpError(400, 'VALIDATION_ERROR', `per_floor: That is ${wanted} offices. Add at most ${MOST_SEATS_AT_ONCE} at a time`);
    }
    const areas = [];
    const numbers = [];
    for (const wing of wings.length ? wings : ['']) {
      for (let floor = body.floor_from; floor <= body.floor_to; floor += 1) {
        for (let n = 1; n <= body.per_floor; n += 1) {
          areas.push(wing ? `Wing ${wing}` : ONLY_WING);
          numbers.push(officeNumber(wing, floor, n));
        }
      }
    }
    res.status(201).json({ data: await addPlaces(req.vendorId, areas, numbers) });
  });

  // A block of seats at once.
  router.post('/bulk', async (req, res) => {
    const body = parse(bulkSchema, req.body);
    await assertTheatre(req.vendorId);
    if (body.row_to < body.row_from) throw new HttpError(400, 'VALIDATION_ERROR', 'row_to: The last row comes before the first');
    if (body.seat_to < body.seat_from) throw new HttpError(400, 'VALIDATION_ERROR', 'seat_to: The last seat comes before the first');
    const rowsWanted = body.row_to.charCodeAt(0) - body.row_from.charCodeAt(0) + 1;
    const wanted = rowsWanted * (body.seat_to - body.seat_from + 1);
    if (wanted > MOST_SEATS_AT_ONCE) {
      throw new HttpError(400, 'VALIDATION_ERROR', `seat_to: That is ${wanted} seats. Add at most ${MOST_SEATS_AT_ONCE} at a time`);
    }
    const numbers = [];
    for (let r = 0; r < rowsWanted; r += 1) {
      const row = String.fromCharCode(body.row_from.charCodeAt(0) + r);
      for (let seat = body.seat_from; seat <= body.seat_to; seat += 1) numbers.push(`${body.prefix ? `${body.prefix}-` : ''}${row}${seat}`);
    }
    res.status(201).json({ data: await addPlaces(req.vendorId, numbers.map(() => body.area), numbers) });
  });

  // A whole screen's seats, or a whole wing's offices, at once (to undo a block made by mistake). Orders already placed stay in
  // the history.
  router.post('/remove-area', async (req, res) => {
    const { area } = parse(areaSchema, req.body);
    const { rows: vendor } = await db.query(`SELECT venue_type FROM vendors WHERE id = $1`, [req.vendorId]);
    const office = isOffice(vendor[0]?.venue_type);
    if (!office) await assertTheatre(req.vendorId);
    const busy = await db.query(
      `SELECT count(*) AS n FROM orders o JOIN dining_tables t ON t.id = o.table_id
        WHERE t.vendor_id = $1 AND t.area = $2 AND o.status IN ('pending', 'accepted') AND ${inKitchen('o')}`,
      [req.vendorId, area],
    );
    if (Number(busy.rows[0].n) > 0) {
      throw office
        ? conflict('WING_BUSY', 'This wing has orders that are not finished. Finish them first.')
        : conflict('SCREEN_BUSY', 'This screen has orders that are not finished. Finish them first.');
    }
    const { rowCount } = await db.query(`DELETE FROM dining_tables WHERE vendor_id = $1 AND area = $2`, [req.vendorId, area]);
    if (!rowCount) throw notFound(office ? 'Wing' : 'Screen');
    await record(db, office ? 'offices.removed' : 'seats.removed', {
      vendorId: req.vendorId,
      actor: req.vendorEmail,
      detail: office ? { wing: area, offices: rowCount } : { screen: area, seats: rowCount },
    });
    res.json({ data: { removed: rowCount } });
  });

  // The QR codes of many seats (or tables) in one answer, for a printed sheet of stickers. Switched-off ones are left out.
  router.get('/qr-sheet', async (req, res) => {
    const { area } = parse(areaSchema.partial(), req.query);
    const { rows } = await db.query(
      `SELECT id, number, area, qr_token FROM dining_tables WHERE vendor_id = $1 AND is_active AND ($2::text IS NULL OR area = $2)`,
      [req.vendorId, area ?? null],
    );
    if (rows.length > MOST_SEATS_AT_ONCE) {
      throw new HttpError(400, 'TOO_MANY', `That is ${rows.length} codes. Print one screen at a time (at most ${MOST_SEATS_AT_ONCE}).`);
    }
    rows.sort((a, b) => byNumber.compare(a.area, b.area) || byNumber.compare(a.number, b.number));
    const data = await Promise.all(
      rows.map(async (t) => ({ id: t.id, number: t.number, area: t.area, svg: await QRCode.toString(qrLink(t.qr_token), { type: 'svg', margin: 0, errorCorrectionLevel: 'Q' }) })),
    );
    res.set('Cache-Control', 'private, no-store').json({ data });
  });

  router.post('/', async (req, res) => {
    const body = parse(createSchema, req.body);
    const { rows } = await db.query(
      `INSERT INTO dining_tables (vendor_id, number, capacity, area, is_active, code)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *, false AS occupied`,
      [req.vendorId, body.number, body.capacity, body.area, body.is_active, randomCode()],
    );
    res.status(201).json({ data: tableOut(rows[0], qrLink(rows[0].qr_token)) });
  });

  router.get('/:id', async (req, res) => {
    const { rows } = await db.query(`${SELECT} WHERE t.id = $1 AND t.vendor_id = $2`, [req.params.id, req.vendorId]);
    if (!rows[0]) throw notFound('Table');
    res.json({ data: tableOut(rows[0], qrLink(rows[0].qr_token)) });
  });

  // Only the fields present in the body change. (Editing the capacity of an inactive table must not
  // switch it back on.)
  router.patch('/:id', async (req, res) => {
    const body = parse(patchSchema, req.body);
    const { rowCount } = await db.query(
      `UPDATE dining_tables SET
         number     = COALESCE($3, number),
         capacity   = COALESCE($4, capacity),
         area       = COALESCE($5, area),
         is_active  = COALESCE($6, is_active),
         updated_at = now()
       WHERE id = $1 AND vendor_id = $2`,
      [req.params.id, req.vendorId, body.number ?? null, body.capacity ?? null, body.area ?? null, body.is_active ?? null],
    );
    if (!rowCount) throw notFound('Table');
    const { rows } = await db.query(`${SELECT} WHERE t.id = $1 AND t.vendor_id = $2`, [req.params.id, req.vendorId]);
    res.json({ data: tableOut(rows[0], qrLink(rows[0].qr_token)) });
  });

  // --- The table's running bill: every order of this table that is not paid yet (and not cancelled), added up. -----------------
  const openOrders = (q, tableId, vendorId, { lock = false } = {}) =>
    q.query(
      // An order that must be paid first (a theatre's online order) is never part of a bill: nothing was served for it, and the next show's
      // audience sits in the same seat.
      `SELECT * FROM orders WHERE table_id = $1 AND vendor_id = $2 AND payment_status = 'unpaid' AND status <> 'cancelled' AND NOT pay_first ORDER BY id${lock ? ' FOR UPDATE' : ''}`,
      [tableId, vendorId],
    );

  router.get('/:id/bill', async (req, res) => {
    const table = await db.query(`SELECT id, number FROM dining_tables WHERE id = $1 AND vendor_id = $2`, [req.params.id, req.vendorId]);
    if (!table.rows[0]) throw notFound('Table');
    const { rows } = await openOrders(db, table.rows[0].id, req.vendorId);
    const items = await loadOrderItems(db, rows.map((o) => o.id));
    res.json({
      data: {
        table_number: table.rows[0].number,
        count: rows.length,
        total: toRupees(rows.reduce((n, o) => n + o.total_paise, 0)),
        // For the printed bill.
        subtotal: toRupees(rows.reduce((n, o) => n + o.subtotal_paise, 0)),
        discount: toRupees(rows.reduce((n, o) => n + o.discount_paise, 0)),
        tax: toRupees(rows.reduce((n, o) => n + o.tax_paise, 0)),
        orders: rows.map((o) => ({
          id: o.id,
          number: o.order_no,
          status: o.status,
          subtotal: toRupees(o.subtotal_paise),
          full_tax: toRupees(o.tax_paise + o.discount_tax_paise),
          total: toRupees(o.total_paise),
          created_at: o.created_at,
          items: (items.get(o.id) ?? []).map((i) => ({ name: i.name, quantity: i.quantity, line_total: i.line_total, options: i.options.map((o) => ({ name: o.name })) })),
        })),
      },
    });
  });

  // One cash payment at the table for everything ordered so far: all its unpaid orders are marked paid together. Orders that come in
  // later get their own bill.
  // `order_ids`: the orders on the bill staff were looking at. If the bill has changed since (an order paid online, or a new one),
  // nothing is recorded, so the cash collected and the cash recorded cannot differ.
  const settleSchema = z.object({ method: z.enum(['cash']), order_ids: z.array(z.coerce.number().int().positive()).max(500).optional() });
  router.post('/:id/settle', async (req, res) => {
    const { method, order_ids: shown } = parse(settleSchema, req.body ?? {});
    if (!config.paymentMethods.has(method)) {
      throw conflict('METHOD_NOT_AVAILABLE', "Cash payments aren't available right now.");
    }
    // First make sure nobody at the table has just paid online: the cash to collect would be less than the bill shown.
    let arrivedOnline = false;
    for (const order of (await openOrders(db, req.params.id, req.vendorId)).rows) {
      if (await settleOpenAttempts(db, order.id)) arrivedOnline = true;
    }
    if (arrivedOnline) {
      throw conflict('PAID_ONLINE', 'Some of this bill has just been paid online. Close this and open the bill again to see what is left.');
    }
    const result = await db.tx(async (t) => {
      const table = await t.query(`SELECT id FROM dining_tables WHERE id = $1 AND vendor_id = $2`, [req.params.id, req.vendorId]);
      if (!table.rows[0]) throw notFound('Table');
      const { rows } = await openOrders(t, table.rows[0].id, req.vendorId, { lock: true });
      if (rows.length === 0) throw conflict('NOTHING_TO_PAY', 'This table has no unpaid orders.');
      if (shown && (shown.length !== rows.length || rows.some((o) => !shown.includes(Number(o.id))))) {
        throw conflict('BILL_CHANGED', 'This bill has changed since you opened it. Check the new total before taking the money.');
      }
      for (const o of rows) {
        const paid = await t.query(
          `INSERT INTO payments (order_id, provider, amount_paise, status, paid_at, recorded_by) VALUES ($1, $2, $3, 'paid', now(), $4) RETURNING id`,
          [o.id, method, o.total_paise, req.vendorEmail],
        );
        await t.query(`UPDATE orders SET payment_status = 'paid', payment_method = $2, paid_at = now() WHERE id = $1`, [o.id, method]);
        await record(t, 'payment.cash', { vendorId: req.vendorId, orderId: o.id, paymentId: paid.rows[0].id, actor: req.vendorEmail, detail: { table_bill: true } });
      }
      return { ids: rows.map((o) => o.id), settled: rows.length, total: toRupees(rows.reduce((n, o) => n + o.total_paise, 0)) };
    });
    const { ids, ...summary } = result;
    for (const id of ids) await closeOpenQrs(db, id);
    res.json({ data: { ...summary, method } });
  });

  // A discount on everything the table still has to pay: split over those orders, so each one's figures stay true. `order_ids` is
  // the bill staff were looking at, as for taking the cash.
  const billSchema = z.object({ order_ids: z.array(z.coerce.number().int().positive()).max(500).optional() });
  const changeBillDiscount = async (req, wanted, shown) => {
    const table = (await db.query(`SELECT id FROM dining_tables WHERE id = $1 AND vendor_id = $2`, [req.params.id, req.vendorId])).rows[0];
    if (!table) throw notFound('Table');
    await checkNotPaidOnline(db, (await openOrders(db, table.id, req.vendorId)).rows.map((o) => o.id));
    const ids = await db.tx(async (t) => {
      const { rows } = await openOrders(t, table.id, req.vendorId, { lock: true });
      if (rows.length === 0) throw conflict('NOTHING_TO_PAY', 'This table has no unpaid orders.');
      if (shown && (shown.length !== rows.length || rows.some((o) => !shown.includes(Number(o.id))))) {
        throw conflict('BILL_CHANGED', 'This bill has changed since you opened it. Check it again before giving the discount.');
      }
      await applyDiscount(t, rows, wanted, { vendorId: req.vendorId, actor: req.vendorEmail });
      return rows.map((o) => o.id);
    });
    await closeOldQrs(db, ids);
    return { orders: ids.length };
  };

  router.post('/:id/discount', async (req, res) => {
    const { order_ids: shown } = parse(billSchema, req.body ?? {});
    res.json({ data: await changeBillDiscount(req, parse(discountSchema, { type: req.body?.type, value: req.body?.value }), shown) });
  });

  router.delete('/:id/discount', async (req, res) => {
    res.json({ data: await changeBillDiscount(req, null) });
  });

  // A new random code (for example after it has been shared): the printed card must be replaced.
  router.post('/:id/code', async (req, res) => {
    const { rows } = await db.query(
      `UPDATE dining_tables SET code = $3, updated_at = now() WHERE id = $1 AND vendor_id = $2 RETURNING *, false AS occupied`,
      [req.params.id, req.vendorId, randomCode()],
    );
    if (!rows[0]) throw notFound('Table');
    await forgetAll(db, `code:${rows[0].id}`); // the new code starts with a clean count of wrong tries
    res.json({ data: tableOut(rows[0], qrLink(rows[0].qr_token)) });
  });

  // A new table link (for example after a photo of the QR code went around): the old link stops working, and the card is printed again.
  router.post('/:id/link', async (req, res) => {
    const { rows } = await db.query(
      `UPDATE dining_tables SET qr_token = replace(gen_random_uuid()::text, '-', ''), code = $3, updated_at = now()
        WHERE id = $1 AND vendor_id = $2 RETURNING *, false AS occupied`,
      [req.params.id, req.vendorId, randomCode()],
    );
    if (!rows[0]) throw notFound('Table');
    await forgetAll(db, `code:${rows[0].id}`);
    await record(db, 'table.new_link', { vendorId: req.vendorId, actor: req.vendorEmail, detail: { table: rows[0].number } });
    res.json({ data: tableOut(rows[0], qrLink(rows[0].qr_token)) });
  });

  router.delete('/:id', async (req, res) => {
    const { rowCount } = await db.query(`DELETE FROM dining_tables WHERE id = $1 AND vendor_id = $2`, [req.params.id, req.vendorId]);
    if (!rowCount) throw notFound('Table');
    res.status(204).end();
  });

  // QR image for one table (PNG). The admin app fetches it with its auth header and shows a blob URL.
  router.get('/:id/qr.png', async (req, res) => {
    const { rows } = await db.query(`SELECT qr_token FROM dining_tables WHERE id = $1 AND vendor_id = $2`, [
      req.params.id,
      req.vendorId,
    ]);
    if (!rows[0]) throw notFound('Table');
    const size = Math.min(2048, Math.max(128, Number(req.query.size) || 1024));
    const png = await QRCode.toBuffer(qrLink(rows[0].qr_token), {
      type: 'png',
      width: size,
      margin: 2,
      errorCorrectionLevel: 'H',
    });
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'private, no-store' }).send(png); // a new link must never show the old code
  });

  return router;
}
