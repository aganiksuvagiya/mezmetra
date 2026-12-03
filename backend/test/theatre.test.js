// Theatres: a QR code on each seat. An order paid online reaches the kitchen only once the money has arrived; a cash order reaches it
// at once. Restaurants behave as before.
process.env.NODE_ENV = 'test';
delete process.env.DATABASE_URL;
process.env.PAYMENT_METHODS = 'cash,razorpay,phonepe';

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac } from 'node:crypto';

const { config } = await import('../src/config.js');
const { createDb } = await import('../src/db.js');
const { migrate } = await import('../src/migrate.js');
const { createApp } = await import('../src/app.js');
const { createRestaurantAccount } = await import('../src/lib/accounts.js');
const { signToken } = await import('../src/middleware/auth.js');

const KEY = 'rzp_test_abcdef123456';
const SECRET = 'secret-value-123';
const PASSWORD = 'a-long-enough-password';

let db;
let server;
let base;
let mock;
const payments = new Map(); // fake Razorpay: payment id -> { amount, order_id }
let rzpOrders = 0;

const listen = (handler) =>
  new Promise((resolve) => {
    const s = http.createServer(handler).listen(0, '127.0.0.1', () => resolve(s));
  });
const urlOf = (s) => `http://127.0.0.1:${s.address().port}`;

async function call(root, method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(`${root}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get('content-type') || '';
  const payload = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, body: payload, headers: res.headers };
}
const api = (method, path, options) => call(base, method, path, options);

/** A business with one dish and one seat (or table). `online` switches Razorpay on with the fake's keys. */
async function business(name, { venue = 'theatre', online = true, seat = 'F12', area = 'Screen 1' } = {}) {
  const vendor = await createRestaurantAccount(db, { name, email: `${name.toLowerCase().replace(/\W+/g, '.')}@mezmitra.test`, password: PASSWORD, venue_type: venue });
  const token = signToken(vendor.id);
  if (online) {
    const saved = await api('PUT', '/api/admin/payment-settings', { token, body: { razorpay_enabled: true, razorpay_key_id: KEY, razorpay_key_secret: SECRET, current_password: PASSWORD } });
    assert.equal(saved.status, 200);
  }
  const category = (await api('POST', '/api/admin/categories', { token, body: { name: 'Snacks' } })).body.data;
  const item = (await api('POST', '/api/admin/items', { token, body: { category_id: category.id, name: 'Popcorn', price: 150 } })).body.data;
  const table = (await api('POST', '/api/admin/tables', { token, body: { number: seat, capacity: 1, area } })).body.data;
  return { vendor, token, item, table, qr: table.qr_url.split('/').pop() };
}

const place = (shop, body = {}) =>
  api('POST', `/api/public/t/${shop.qr}/orders`, {
    body: { items: [{ item_id: shop.item.id, quantity: 1, option_ids: [] }], note: '', ...body },
    headers: { 'Idempotency-Key': `k-${Math.random()}` },
  });

/** The diner pays online, the way the checkout window reports it. */
async function payOnline(order) {
  const started = await api('POST', `/api/public/orders/${order.token}/razorpay`);
  assert.equal(started.status, 200);
  const orderId = started.body.data.razorpay_order_id;
  const paymentId = `pay_T${payments.size + 1}`;
  payments.set(paymentId, { amount: started.body.data.amount_paise, order_id: orderId });
  const signature = createHmac('sha256', SECRET).update(`${orderId}|${paymentId}`).digest('hex');
  return api('POST', `/api/public/orders/${order.token}/razorpay/verify`, { body: { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } });
}

const list = async (shop, query = '') => (await api('GET', `/api/admin/orders${query}`, { token: shop.token })).body.data;

before(async () => {
  db = await createDb({ pgliteDir: 'memory' });
  await migrate(db, { log: () => {} });
  server = await listen(createApp({ db, rateLimits: false }));
  base = urlOf(server);
  mock = await listen((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      const path = req.url.split('?')[0];
      if (req.method === 'POST' && path === '/v1/orders') {
        rzpOrders += 1;
        return res.end(JSON.stringify({ id: `order_T${String(rzpOrders).padStart(6, '0')}`, entity: 'order', amount: JSON.parse(data).amount }));
      }
      const one = path.match(/^\/v1\/payments\/(pay_[A-Za-z0-9]+)$/);
      if (one && payments.has(one[1])) return res.end(JSON.stringify({ id: one[1], entity: 'payment', currency: 'INR', status: 'captured', ...payments.get(one[1]) }));
      return res.end(JSON.stringify({ entity: 'collection', count: 0, items: [] }));
    });
  });
  config.razorpayApiBase = `${urlOf(mock)}/v1`;
});

after(async () => {
  await new Promise((r) => server.close(r));
  await new Promise((r) => mock.close(r));
  await db.close();
});

describe('a theatre', () => {
  let theatre;
  before(async () => {
    theatre = await business('Galaxy Cinema');
  });

  it('is not for the business itself to change; saving its other settings leaves it as it is', async () => {
    const plain = await business('Plain Cafe', { venue: 'restaurant', online: false });
    assert.equal((await api('GET', '/api/auth/me', { token: plain.token })).body.data.venue_type, 'restaurant');
    assert.equal((await api('GET', '/api/auth/me', { token: theatre.token })).body.data.venue_type, 'theatre');
    for (const [token, venue_type] of [[plain.token, 'theatre'], [theatre.token, 'restaurant']]) {
      const refused = await api('PATCH', '/api/admin/vendor', { token, body: { venue_type, name: 'Changed Name' } });
      assert.equal(refused.status, 403);
    }
    const me = (await api('GET', '/api/auth/me', { token: plain.token })).body.data;
    assert.deepEqual([me.venue_type, me.name], ['restaurant', 'Plain Cafe'], 'nothing of a refused change is saved');
    assert.equal((await api('PATCH', '/api/admin/vendor', { token: plain.token, body: { venue_type: 'stadium' } })).status, 400);
    assert.equal((await api('PATCH', '/api/admin/vendor', { token: theatre.token, body: { name: 'Galaxy Cinema' } })).body.data.venue_type, 'theatre');
  });

  it('offers a seat cash and online payment, and asks for no table code', async () => {
    await api('PATCH', '/api/admin/vendor', { token: theatre.token, body: { table_code_mode: 'required' } });
    const menu = (await api('GET', `/api/public/t/${theatre.qr}`)).body.data;
    assert.equal(menu.vendor.venue_type, 'theatre');
    assert.deepEqual(menu.table, { number: 'F12', code_mode: 'off' });
    assert.equal(menu.payment_options.cash, true);
    assert.equal(menu.payment_options.razorpay, true);
  });

  it('takes no orders while no way of paying is on', async () => {
    const unready = await business('Unready Talkies', { online: false });
    const off = await db.query(`UPDATE vendor_payment_settings SET cash_enabled = false WHERE vendor_id = $1`, [unready.vendor.id]);
    assert.equal(off.rowCount, 1);
    const r = await place(unready);
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'PAYMENTS_NOT_SET_UP');
    assert.match(r.body.error.message, /theatre/);
  });

  it('keeps an unpaid online order out of the kitchen and out of the open figures', async () => {
    const placed = await place(theatre); // no way of paying named: a theatre's order is then an online one
    assert.equal(placed.status, 201);
    assert.equal(placed.body.data.awaiting_payment, true);
    for (const status of ['active', 'pending', 'preparing', 'ready']) assert.deepEqual(await list(theatre, `?status=${status}`), [], status);
    const counts = (await api('GET', '/api/admin/orders/counts', { token: theatre.token })).body.data;
    assert.deepEqual([counts.all, counts.pending, counts.active], [1, 0, 0]);
    const board = (await api('GET', '/api/admin/dashboard/overview', { token: theatre.token })).body.data;
    assert.deepEqual([board.live_orders, board.today_orders, board.latest_orders.length], [0, 0, 0]);
    const seat = (await api('GET', `/api/admin/tables/${theatre.table.id}`, { token: theatre.token })).body.data;
    assert.deepEqual([seat.open_orders, seat.unpaid_total, seat.availability], [0, 0, 'available']);
    assert.equal((await api('GET', `/api/admin/tables/${theatre.table.id}/bill`, { token: theatre.token })).body.data.count, 0);

    // Staff can still find it under "all", and cannot send it to the kitchen unpaid.
    const [waiting] = await list(theatre);
    assert.equal(waiting.awaiting_payment, true);
    const accept = await api('PATCH', `/api/admin/orders/${waiting.id}/status`, { token: theatre.token, body: { status: 'accepted' } });
    assert.equal(accept.status, 409);
    assert.equal(accept.body.error.code, 'PAYMENT_REQUIRED');
    assert.equal((await api('PATCH', `/api/admin/orders/${waiting.id}/status`, { token: theatre.token, body: { status: 'cancelled' } })).status, 200);
  });

  it('sends the order to the kitchen the moment it is paid online', async () => {
    const order = (await place(theatre)).body.data;
    const paid = await payOnline(order);
    assert.equal(paid.status, 200);
    const now = (await api('GET', `/api/public/orders/${order.token}`)).body.data;
    assert.deepEqual([now.status, now.payment_status, now.awaiting_payment], ['accepted', 'paid', false]);
    const [live] = await list(theatre, '?status=active');
    assert.equal(live.number, order.number);
    assert.equal(live.table_number, 'F12');
    assert.equal(live.queued_at, live.paid_at, 'the kitchen counts the wait from when the order reached it');
    const board = (await api('GET', '/api/admin/dashboard/overview', { token: theatre.token })).body.data;
    assert.deepEqual([board.live_orders, board.today_orders], [1, 1]);
  });

  it('also goes to the kitchen when staff record the money themselves', async () => {
    const order = (await place(theatre)).body.data;
    const waiting = (await list(theatre)).find((o) => o.number === order.number);
    assert.equal((await api('POST', `/api/admin/orders/${waiting.id}/cash-payment`, { token: theatre.token })).status, 200);
    const pending = await list(theatre, '?status=pending');
    assert.deepEqual(pending.map((o) => o.number), [order.number]);
    assert.equal((await api('PATCH', `/api/admin/orders/${waiting.id}/status`, { token: theatre.token, body: { status: 'accepted' } })).status, 200);
  });

  it('calls staff to a seat, but brings no bill', async () => {
    const bill = await api('POST', `/api/public/t/${theatre.qr}/requests`, { body: { kind: 'bill' } });
    assert.equal(bill.status, 409);
    assert.equal(bill.body.error.code, 'NOT_AVAILABLE');
    assert.equal((await api('POST', `/api/public/t/${theatre.qr}/requests`, { body: { kind: 'waiter' } })).status, 201);
  });

  it('says "Seat" in the sales spreadsheet, and leaves unpaid orders out of it', async () => {
    await place(theatre); // never paid
    const csv = (await api('GET', '/api/admin/reports/orders.csv', { token: theatre.token })).body.toString('utf8');
    const [header, ...rows] = csv.trim().split(/\r?\n/);
    assert.match(header, /,Seat,/);
    assert.ok(rows.length >= 2);
    assert.ok(rows.every((row) => !row.includes(',unpaid,') || row.includes(',cancelled,')), 'no order waiting for payment');
  });

  it('can list every open order at once, and only open ones that way', async () => {
    assert.equal((await api('GET', '/api/admin/orders?status=active&per_page=500', { token: theatre.token })).status, 200);
    assert.equal((await api('GET', '/api/admin/orders?per_page=101', { token: theatre.token })).status, 400);
    assert.equal((await api('GET', '/api/admin/orders?status=active&per_page=501', { token: theatre.token })).status, 400);
  });
});

describe('cash at a theatre', () => {
  let shop;
  before(async () => {
    shop = await business('Cash Talkies');
  });

  it('sends a cash order to the kitchen at once, for the money to be collected at the seat', async () => {
    const placed = await place(shop, { pay_pref: 'counter' });
    assert.equal(placed.status, 201);
    const order = placed.body.data;
    assert.deepEqual([order.awaiting_payment, order.payment_status], [false, 'unpaid']);
    const [live] = await list(shop, '?status=active');
    assert.deepEqual([live.number, live.pay_pref], [order.number, 'counter']);
    assert.equal(live.queued_at, live.created_at);
    const step = (status) => api('PATCH', `/api/admin/orders/${live.id}/status`, { token: shop.token, body: { status } });
    assert.equal((await step('accepted')).status, 200);
    // It is completed only once the cash has been recorded.
    assert.equal((await step('completed')).body.error.code, 'PAYMENT_REQUIRED');
    assert.equal((await api('POST', `/api/admin/orders/${live.id}/cash-payment`, { token: shop.token })).status, 200);
    assert.equal((await step('completed')).status, 200);
  });

  it('is enough on its own: a theatre with no online payment can take orders', async () => {
    const counter = await business('Counter Talkies', { online: false });
    const placed = await place(counter);
    assert.equal(placed.status, 201);
    assert.equal(placed.body.data.awaiting_payment, false);
  });

  it('is refused once the theatre switches it off', async () => {
    const off = await api('PUT', '/api/admin/payment-settings', { token: shop.token, body: { cash_enabled: false, current_password: PASSWORD } });
    assert.equal(off.status, 200);
    assert.equal((await api('GET', `/api/public/t/${shop.qr}`)).body.data.payment_options.cash, false);
    const refused = await place(shop, { pay_pref: 'counter' });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, 'PAYMENT_METHOD_UNAVAILABLE');
    assert.equal((await place(shop)).body.data.awaiting_payment, true);
  });
});

describe('a restaurant beside it', () => {
  it('sends an unpaid order to the kitchen at once, as before', async () => {
    const cafe = await business('Corner Cafe', { venue: 'restaurant', seat: 'T-01', area: 'Indoor' });
    const order = (await place(cafe, { pay_pref: 'counter' })).body.data;
    assert.equal(order.awaiting_payment, false);
    const [live] = await list(cafe, '?status=active');
    assert.equal(live.number, order.number);
    assert.equal(live.queued_at, live.created_at);
    assert.equal((await api('GET', `/api/admin/tables/${cafe.table.id}/bill`, { token: cafe.token })).body.data.count, 1);
    assert.equal((await api('POST', `/api/public/t/${cafe.qr}/requests`, { body: { kind: 'bill' } })).status, 201);
    const menu = (await api('GET', `/api/public/t/${cafe.qr}`)).body.data;
    assert.equal(menu.vendor.venue_type, 'restaurant');
    assert.equal(menu.payment_options.cash, true);
  });
});

describe("request limits when a theatre's crowd shares one address", () => {
  let guarded; // the app with its limits on
  let root;
  let theatre;
  const seats = [];
  const many = async (count, request) => {
    const statuses = [];
    for (let i = 0; i < count; i += 40) {
      const batch = Array.from({ length: Math.min(40, count - i) }, (_, k) => request(i + k));
      statuses.push(...(await Promise.all(batch)).map((r) => r.status));
    }
    return statuses;
  };

  before(async () => {
    guarded = await listen(createApp({ db }));
    root = urlOf(guarded);
    theatre = await business('Crowd Cinema', { seat: 'A1' });
    seats.push(theatre.qr);
    for (let n = 2; n <= 9; n += 1) {
      const seat = (await api('POST', '/api/admin/tables', { token: theatre.token, body: { number: `A${n}`, capacity: 1, area: 'Screen 1' } })).body.data;
      seats.push(seat.qr_url.split('/').pop());
    }
  });

  after(async () => {
    await new Promise((r) => guarded.close(r));
  });

  it('lets far more than a restaurant limit through for a theatre, counted per seat', async () => {
    const statuses = await many(8 * 119, (i) => call(root, 'GET', `/api/public/t/${seats[i % 8]}/requests`));
    assert.deepEqual([...new Set(statuses)], [200], '952 requests from one address');
    // One seat on its own still cannot flood the server.
    const flood = await many(130, () => call(root, 'GET', `/api/public/t/${seats[8]}/requests`));
    assert.equal(flood.filter((s) => s === 200).length, 120);
    assert.equal(flood.filter((s) => s === 429).length, 10);
  });

  it('takes more than 60 orders a minute from one address in a theatre', async () => {
    const rowB = []; // seats that have not been used in this minute
    for (let n = 1; n <= 7; n += 1) {
      const seat = (await api('POST', '/api/admin/tables', { token: theatre.token, body: { number: `B${n}`, capacity: 1, area: 'Screen 1' } })).body.data;
      rowB.push(seat.qr_url.split('/').pop());
    }
    const statuses = await many(63, (i) =>
      call(root, 'POST', `/api/public/t/${rowB[i % 7]}/orders`, {
        body: { items: [{ item_id: theatre.item.id, quantity: 1, option_ids: [] }], note: '' },
        headers: { 'Idempotency-Key': `crowd-${i}-key` },
      }),
    );
    assert.deepEqual([...new Set(statuses)], [201]);
  });

  it('keeps the limit of a restaurant as it was, whatever the theatre used', async () => {
    const cafe = await business('Quiet Cafe', { venue: 'restaurant', online: false, seat: 'T-09' });
    const statuses = await many(905, () => call(root, 'GET', `/api/public/t/${cafe.qr}/requests`));
    assert.equal(statuses.filter((s) => s === 200).length, 900);
    assert.equal(statuses.filter((s) => s === 429).length, 5);
  });

  it('answers links that do not exist as before', async () => {
    const unknown = await call(root, 'GET', '/api/public/orders/00000000-0000-0000-0000-000000000000');
    assert.ok([404, 429].includes(unknown.status));
    assert.ok([404, 429].includes((await call(root, 'GET', '/api/public/orders/------------------------------------')).status));
  });
});

describe('seats made a block at a time', () => {
  let theatre;
  const bulk = (body, shop = theatre) => api('POST', '/api/admin/tables/bulk', { token: shop.token, body: { area: 'Screen 2', prefix: 's2', row_from: 'a', row_to: 'C', seat_from: 1, seat_to: 12, ...body } });
  const seats = async (area) => (await api('GET', `/api/admin/tables?area=${encodeURIComponent(area)}`, { token: theatre.token })).body.data;

  before(async () => {
    theatre = await business('Block Cinema');
  });

  it('makes every seat of the rows, each with its own link, and skips those already there', async () => {
    const made = await bulk({});
    assert.equal(made.status, 201);
    assert.deepEqual(made.body.data, { created: 36, already_there: 0 });
    const all = await seats('Screen 2');
    assert.equal(all.length, 36);
    assert.ok(all.some((t) => t.number === 'S2-A1') && all.some((t) => t.number === 'S2-C12'));
    assert.equal(new Set(all.map((t) => t.qr_url)).size, 36);
    assert.ok(all.every((t) => t.capacity === 1 && t.is_active && /^\d{4}$/.test(t.code)));
    assert.deepEqual((await bulk({ row_to: 'D' })).body.data, { created: 12, already_there: 36 });
    // Without a short code the numbers are the row and seat alone.
    assert.deepEqual((await bulk({ area: 'Screen 3', prefix: '', row_to: 'A', seat_to: 2 })).body.data, { created: 2, already_there: 0 });
    assert.deepEqual((await seats('Screen 3')).map((t) => t.number).sort(), ['A1', 'A2']);
  });

  it('refuses a block that makes no sense or is too big, and restaurants', async () => {
    for (const body of [{ row_to: 'a', row_from: 'c' }, { seat_from: 5, seat_to: 4 }, { row_to: 'Z', seat_to: 30 }, { row_from: 'AA' }, { prefix: 'screen 1' }, { area: ' ' }]) {
      assert.equal((await bulk(body)).status, 400, JSON.stringify(body));
    }
    const cafe = await business('Block Cafe', { venue: 'restaurant', online: false, seat: 'T-1' });
    const refused = await bulk({}, cafe);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, 'NOT_A_THEATRE');
    assert.equal((await api('POST', '/api/admin/tables/remove-area', { token: cafe.token, body: { area: 'Screen 1' } })).status, 409);
  });

  it('gives the codes of a screen for one printed sheet, in seat order', async () => {
    const sheet = await api('GET', '/api/admin/tables/qr-sheet?area=Screen%202', { token: theatre.token });
    assert.equal(sheet.status, 200);
    assert.equal(sheet.body.data.length, 48);
    assert.deepEqual(sheet.body.data.slice(0, 3).map((t) => t.number), ['S2-A1', 'S2-A2', 'S2-A3']);
    assert.equal(sheet.body.data[11].number, 'S2-A12');
    assert.match(sheet.body.data[0].svg, /^<svg [^>]*>/);
    assert.equal((await api('GET', '/api/admin/tables/qr-sheet', { token: theatre.token })).body.data.length, 1 + 48 + 2);
    assert.equal((await api('GET', '/api/admin/tables/qr-sheet?area=Screen%202')).status, 401);
  });

  it('removes a whole screen, but not while it has unfinished orders; other restaurants are untouched', async () => {
    const [seat] = await seats('Screen 3');
    const link = seat.qr_url.split('/').pop();
    const order = (await place({ ...theatre, qr: link })).body.data;
    await payOnline(order);
    const busy = await api('POST', '/api/admin/tables/remove-area', { token: theatre.token, body: { area: 'Screen 3' } });
    assert.equal(busy.status, 409);
    assert.equal(busy.body.error.code, 'SCREEN_BUSY');
    const [live] = await list(theatre, '?status=active');
    assert.equal((await api('PATCH', `/api/admin/orders/${live.id}/status`, { token: theatre.token, body: { status: 'completed' } })).status, 200);
    const other = await business('Other Cinema', { area: 'Screen 3', seat: 'Z9' });
    assert.deepEqual((await api('POST', '/api/admin/tables/remove-area', { token: theatre.token, body: { area: 'Screen 3' } })).body.data, { removed: 2 });
    assert.equal((await seats('Screen 3')).length, 0);
    assert.equal((await api('GET', `/api/admin/tables/${other.table.id}`, { token: other.token })).status, 200);
    assert.equal((await api('GET', `/api/public/t/${link}`)).status, 404);
    assert.equal((await list(theatre, '?status=completed'))[0].table_number, seat.number, 'the history stays');
    assert.equal((await api('POST', '/api/admin/tables/remove-area', { token: theatre.token, body: { area: 'Screen 3' } })).status, 404);
  });
});

describe('what staff hear and print at a theatre', () => {
  it('reads a seat in its parts, and calls it a seat', async () => {
    const { orderSentence, requestSentence } = await import('../../admin/src/lib/orderAlert.js');
    const order = { table_number: 'S1-F12', total_quantity: 1, payment_status: 'paid', items: [{ name: 'Popcorn', quantity: 1 }] };
    assert.equal(orderSentence(order, 'en', { theatre: true }), 'New order. Seat S 1, F 12. 1 Popcorn. Paid online.');
    assert.match(orderSentence(order, 'hi', { theatre: true }), /^नया ऑर्डर आया है। सीट एस 1, एफ 12। 1 /);
    assert.equal(requestSentence({ table_number: 'A-07', kind: 'waiter' }, 'en', { theatre: true }), 'Seat A, 7 is calling staff.');
    assert.equal(requestSentence({ table_number: 'F12', kind: 'waiter' }, 'hi', { theatre: true }), 'सीट एफ 12 पर स्टाफ़ को बुलाया है।');
    // A restaurant's are as they were.
    assert.equal(orderSentence({ table_number: 'T-03', total_quantity: 0 }, 'en'), 'New order. Table T 3.');
  });

  it('prints "SEAT" on the slip and "Seat" on the bill', async () => {
    const { orderSlipDocument } = await import('../../admin/src/lib/orderSlip.js');
    const order = { number: 7, table_number: 'S1-F12', created_at: new Date().toISOString(), payment_status: 'paid', items: [{ name: 'Popcorn', quantity: 2 }] };
    assert.match(orderSlipDocument([order], { venueType: 'theatre' }), /<strong>SEAT S1-F12<\/strong>/);
    assert.match(orderSlipDocument([order]), /<strong>TABLE S1-F12<\/strong>/);
    const { billDocument, billOfOrder } = await import('../../admin/src/lib/billSlip.js');
    const bill = billOfOrder({ ...order, items: [{ name: 'Popcorn', quantity: 2, line_total: 300, options: [] }], subtotal: 300, tax: 0, total: 300, payment_method: 'razorpay' });
    assert.match(billDocument(bill, { name: 'Galaxy', venue_type: 'theatre' }), /<div>Seat: S1-F12<\/div>/);
    assert.match(billDocument(bill, { name: 'Cafe' }), /<div>Table: S1-F12<\/div>/);
  });

  it('puts 24 stickers on each sheet, with the seat number under every code', async () => {
    const { stickerSheetDocument, STICKERS_PER_PAGE } = await import('../../admin/src/lib/stickerSheet.js');
    const seats = Array.from({ length: 50 }, (_, i) => ({ number: `A${i + 1}`, area: 'Screen <1>', svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' }));
    const html = stickerSheetDocument(seats, { name: 'Galaxy & Sons' });
    assert.equal(STICKERS_PER_PAGE, 24);
    assert.equal(html.match(/<section class="page">/g).length, 3);
    assert.equal(html.match(/<div class="sticker">/g).length, 50);
    assert.ok(html.includes('Galaxy &amp; Sons') && html.includes('Screen &lt;1&gt;') && html.includes('>A50</p>'));
    assert.ok(!html.includes('<svg'), 'codes are pictures, never markup in the page');
  });
});

describe('the platform owner decides what a customer is', () => {
  let owner;
  const add = (body) => api('POST', '/api/platform/restaurants', { token: owner, body: { password: 'a-long-enough-password', ...body } });
  const typeOf = async (id) => (await api('GET', `/api/platform/restaurants/${id}`, { token: owner })).body.data.venue_type;

  before(async () => {
    config.superAdminEmails.add('theatre.owner@mezmitra.test');
    const account = await createRestaurantAccount(db, { name: 'Platform', email: 'theatre.owner@mezmitra.test', password: PASSWORD });
    owner = signToken(account.id);
  });

  after(() => {
    config.superAdminEmails.delete('theatre.owner@mezmitra.test');
  });

  it('choosing restaurant or theatre when adding them; restaurant unless said otherwise', async () => {
    const hall = await add({ name: 'Owner Cinema', email: 'owner.cinema@mezmitra.test', venue_type: 'theatre' });
    assert.equal(hall.status, 201);
    assert.equal(hall.body.data.venue_type, 'theatre');
    const cafe = await add({ name: 'Owner Cafe', email: 'owner.cafe@mezmitra.test' });
    assert.equal(cafe.body.data.venue_type, 'restaurant');
    assert.equal((await add({ name: 'Owner Arena', email: 'owner.arena@mezmitra.test', venue_type: 'stadium' })).status, 400);
    const listed = (await api('GET', '/api/platform/restaurants?q=owner.c', { token: owner })).body.data;
    assert.deepEqual(listed.map((r) => [r.name, r.venue_type]).sort(), [['Owner Cafe', 'restaurant'], ['Owner Cinema', 'theatre']]);
    const login = await api('POST', '/api/auth/login', { body: { email: 'owner.cinema@mezmitra.test', password: 'a-long-enough-password' } });
    assert.equal(login.body.data.vendor.venue_type, 'theatre');
  });

  it('and changing it later, which is written in the activity record', async () => {
    const [cafe] = (await api('GET', '/api/platform/restaurants?q=owner.cafe', { token: owner })).body.data;
    const profile = (body) => api('POST', `/api/platform/restaurants/${cafe.id}/profile`, { token: owner, body: { name: cafe.name, email: cafe.email, ...body } });
    assert.equal((await profile({ venue_type: 'theatre' })).body.data.venue_type, 'theatre');
    assert.equal(await typeOf(cafe.id), 'theatre');
    // Leaving the type out (an older admin) changes nothing about it.
    assert.equal((await profile({ name: 'Owner Cafe Two' })).body.data.venue_type, 'theatre');
    assert.equal((await profile({ venue_type: 'stadium' })).status, 400);
    const record = (await api('GET', '/api/platform/activity?action=update&q=owner.cafe', { token: owner })).body.data;
    assert.ok(record.some((a) => a.detail.changes?.venue_type?.from === 'restaurant' && a.detail.changes.venue_type.to === 'theatre'));
    // Nobody but the owner can use these.
    const other = await business('Nosy Cafe', { venue: 'restaurant', online: false });
    assert.equal((await api('POST', `/api/platform/restaurants/${cafe.id}/profile`, { token: other.token, body: { name: 'x y', email: cafe.email, venue_type: 'restaurant' } })).status, 403);
  });

  it("including the owner's own business, in its own settings", async () => {
    assert.equal((await api('PATCH', '/api/admin/vendor', { token: owner, body: { venue_type: 'theatre' } })).body.data.venue_type, 'theatre');
    assert.equal((await api('PATCH', '/api/admin/vendor', { token: owner, body: { venue_type: 'restaurant' } })).body.data.venue_type, 'restaurant');
  });
});

describe('a new customer starts with the menu of their type', () => {
  let owner;
  const add = (name, body) => api('POST', '/api/platform/restaurants', { token: owner, body: { name, email: `${name.toLowerCase().replace(/\W+/g, '.')}@mezmitra.test`, password: PASSWORD, ...body } });
  const menuOf = async (id) => {
    const { rows } = await db.query(
      `SELECT c.name AS category, i.name, i.price_paise, i.diet, i.is_active FROM items i JOIN categories c ON c.id = i.category_id
        WHERE i.vendor_id = $1 ORDER BY c.sort_order, i.id`,
      [id],
    );
    return rows;
  };

  before(async () => {
    config.superAdminEmails.add('menu.owner@mezmitra.test');
    owner = signToken((await createRestaurantAccount(db, { name: 'Menus', email: 'menu.owner@mezmitra.test', password: PASSWORD })).id);
  });

  after(() => {
    config.superAdminEmails.delete('menu.owner@mezmitra.test');
  });

  it("a theatre's counter for a theatre, a restaurant's dishes for a restaurant", async () => {
    const hall = await add('Menu Cinema', { venue_type: 'theatre', starter_menu: true });
    assert.equal(hall.status, 201);
    assert.equal(hall.body.data.items, 8);
    const cinema = await menuOf(hall.body.data.id);
    assert.deepEqual([...new Set(cinema.map((i) => i.category))], ['Popcorn & Snacks', 'Drinks']);
    assert.ok(cinema.some((i) => i.name === 'Salted Popcorn' && i.price_paise === 15000));
    assert.ok(cinema.every((i) => i.diet === 'veg' && i.is_active));

    const cafe = await add('Menu Cafe', { venue_type: 'restaurant', starter_menu: true });
    assert.equal(cafe.body.data.items, 11);
    const dishes = await menuOf(cafe.body.data.id);
    assert.deepEqual([...new Set(dishes.map((i) => i.category))], ['Starters', 'Main Course', 'Breads', 'Drinks']);
    assert.ok(!dishes.some((i) => i.name === 'Salted Popcorn'));
    const record = (await api('GET', '/api/platform/activity?action=create&q=menu.c', { token: owner })).body.data;
    assert.ok(record.every((a) => a.detail.starter_menu === true));
  });

  it('only when asked for, and each customer gets their own copy', async () => {
    assert.equal((await add('Empty Cinema', { venue_type: 'theatre' })).body.data.items, 0);
    assert.equal((await add('Empty Cafe', { starter_menu: false })).body.data.items, 0);
    assert.equal((await add('Odd Cafe', { starter_menu: 'yes please' })).status, 400);
    const second = await add('Second Cinema', { venue_type: 'theatre', starter_menu: true });
    assert.equal(second.body.data.items, 8);
    // Refused additions leave nothing behind.
    const before = (await db.query(`SELECT count(*) AS n FROM items`)).rows[0].n;
    assert.equal((await add('Second Cinema', { venue_type: 'theatre', starter_menu: true })).status, 409);
    assert.equal((await db.query(`SELECT count(*) AS n FROM items`)).rows[0].n, before);
  });

  it('has a Hindi name for every sample dish, for the spoken alert', async () => {
    const { STARTER_MENUS } = await import('../src/lib/starterMenus.js');
    const { dishInHindi } = await import('../../admin/src/lib/hindiWords.js');
    const names = Object.values(STARTER_MENUS).flatMap((menu) => menu.flatMap((c) => c.items.map(([name]) => name)));
    assert.equal(names.length, 30); // 11 restaurant, 8 theatre, 11 office canteen
    assert.deepEqual(names.filter((name) => /[A-Za-z]/.test(dishInHindi(name))), []);
  });
});
