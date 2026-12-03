// A discount staff give on an unpaid bill, and the kitchen saying which dishes are sold out.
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
const payments = new Map(); // fake Razorpay: payment id -> { amount, order_id, status }
let rzpOrders = 0;
let captures = 0;

const listen = (handler) =>
  new Promise((resolve) => {
    const s = http.createServer(handler).listen(0, '127.0.0.1', () => resolve(s));
  });
const urlOf = (s) => `http://127.0.0.1:${s.address().port}`;

async function api(method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(`${base}${path}`, {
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
  return { status: res.status, body: payload };
}

/** A restaurant charging 5% tax, with two dishes, one table and online payment switched on. */
async function restaurant(name) {
  const slug = name.toLowerCase().replace(/\W+/g, '.');
  const vendor = await createRestaurantAccount(db, { name, email: `${slug}@mezmitra.test`, password: PASSWORD });
  const token = signToken(vendor.id);
  assert.equal((await api('PATCH', '/api/admin/vendor', { token, body: { tax_percent: 5 } })).status, 200);
  const online = await api('PUT', '/api/admin/payment-settings', { token, body: { razorpay_enabled: true, razorpay_key_id: KEY, razorpay_key_secret: SECRET, current_password: PASSWORD } });
  assert.equal(online.status, 200);
  const category = (await api('POST', '/api/admin/categories', { token, body: { name: 'Food' } })).body.data;
  const dish = async (dishName, price) => (await api('POST', '/api/admin/items', { token, body: { category_id: category.id, name: dishName, price } })).body.data;
  const thali = await dish('Thali', 199);
  const chai = await dish('Chai', 33);
  const table = (await api('POST', '/api/admin/tables', { token, body: { number: 'T-01', capacity: 4 } })).body.data;
  return { vendor, token, slug, thali, chai, table, qr: table.qr_url.split('/').pop() };
}

/** One Thali and two Chai: Rs 265 of dishes, Rs 13.25 tax, Rs 278.25 to pay. */
async function order(shop, lines = [[shop.thali, 1], [shop.chai, 2]]) {
  const placed = await api('POST', `/api/public/t/${shop.qr}/orders`, {
    body: { items: lines.map(([item, quantity]) => ({ item_id: item.id, quantity, option_ids: [] })), note: '', pay_pref: 'counter' },
    headers: { 'Idempotency-Key': `k-${Math.random()}` },
  });
  assert.equal(placed.status, 201);
  const [newest] = (await api('GET', '/api/admin/orders', { token: shop.token })).body.data;
  return { ...newest, token: placed.body.data.token };
}

const give = (shop, o, type, value, token = shop.token) => api('POST', `/api/admin/orders/${o.id}/discount`, { token, body: { type, value } });
const figures = (o) => [o.subtotal, o.discount, o.tax, o.total];

/** The diner opens the online checkout; `pay` makes the fake gateway hold or take the money, `confirm` is the checkout's answer. */
async function checkout(o) {
  const started = await api('POST', `/api/public/orders/${o.token}/razorpay`);
  assert.equal(started.status, 200);
  const orderId = started.body.data.razorpay_order_id;
  const paymentId = `pay_D${Math.random().toString(36).slice(2, 10)}`;
  return {
    pay: (status) => payments.set(paymentId, { amount: started.body.data.amount_paise, order_id: orderId, status }),
    confirm: () =>
      api('POST', `/api/public/orders/${o.token}/razorpay/verify`, {
        body: { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: createHmac('sha256', SECRET).update(`${orderId}|${paymentId}`).digest('hex') },
      }),
  };
}

const age = (o) => db.query(`UPDATE payments SET created_at = now() - interval '20 minutes' WHERE order_id = $1`, [o.id]);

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
        return res.end(JSON.stringify({ id: `order_D${String(rzpOrders).padStart(6, '0')}`, entity: 'order', amount: JSON.parse(data).amount }));
      }
      const ofOrder = path.match(/^\/v1\/orders\/(order_[A-Za-z0-9]+)\/payments$/);
      if (ofOrder) {
        const items = [...payments].filter(([, p]) => p.order_id === ofOrder[1]).map(([id, p]) => ({ id, entity: 'payment', currency: 'INR', ...p }));
        return res.end(JSON.stringify({ entity: 'collection', count: items.length, items }));
      }
      const one = path.match(/^\/v1\/payments\/(pay_[A-Za-z0-9]+)(\/capture)?$/);
      if (one && payments.has(one[1])) {
        if (one[2]) {
          captures += 1;
          payments.get(one[1]).status = 'captured';
        }
        return res.end(JSON.stringify({ id: one[1], entity: 'payment', currency: 'INR', ...payments.get(one[1]) }));
      }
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

describe('a discount on an order', () => {
  let shop;
  before(async () => {
    shop = await restaurant('Offer Cafe');
  });

  it('comes off the dishes, and tax is charged on what is left', async () => {
    const o = await order(shop);
    assert.deepEqual(figures(o), [265, 0, 13.25, 278.25]);
    const given = await give(shop, o, 'amount', 50);
    assert.equal(given.status, 200);
    assert.deepEqual(figures(given.body.data), [265, 50, 10.75, 225.75]);
    assert.equal(given.body.data.full_tax, 13.25);
    const diner = (await api('GET', `/api/public/orders/${o.token}`)).body.data;
    assert.deepEqual(figures(diner), [265, 50, 10.75, 225.75]);
    assert.equal(diner.full_tax, undefined, 'the diner is told what is owed, nothing more');
  });

  it('can be a percentage, and is changed or removed without drifting by a paisa', async () => {
    const o = await order(shop);
    assert.deepEqual(figures((await give(shop, o, 'percent', 10)).body.data), [265, 26.5, 11.93, 250.43]);
    assert.deepEqual(figures((await give(shop, o, 'percent', 33)).body.data), [265, 87.45, 8.88, 186.43]);
    const removed = await api('DELETE', `/api/admin/orders/${o.id}/discount`, { token: shop.token });
    assert.equal(removed.status, 200);
    assert.deepEqual(figures(removed.body.data), [265, 0, 13.25, 278.25]);
  });

  it('is refused when it makes no sense, comes too late, or is not for this person to give', async () => {
    const o = await order(shop);
    for (const [type, value] of [['amount', 0], ['amount', -5], ['percent', 100], ['percent', 150], ['flat', 10], ['amount', 0.001]]) {
      assert.equal((await give(shop, o, type, value)).status, 400, `${type} ${value}`);
    }
    const tooBig = await give(shop, o, 'amount', 264.01);
    assert.equal(tooBig.body.error.code, 'DISCOUNT_TOO_BIG');
    assert.equal((await give(shop, o, 'amount', 264)).status, 200, 'a rupee of the dishes is left');
    const other = await restaurant('Other Cafe');
    assert.equal((await give(shop, o, 'amount', 10, other.token)).status, 404);
    assert.equal((await api('POST', `/api/admin/orders/${o.id}/discount`, { body: { type: 'amount', value: 10 } })).status, 401);

    assert.equal((await api('POST', `/api/admin/orders/${o.id}/cash-payment`, { token: shop.token })).status, 200);
    assert.equal((await give(shop, o, 'amount', 10)).body.error.code, 'ALREADY_PAID');
    assert.equal((await api('DELETE', `/api/admin/orders/${o.id}/discount`, { token: shop.token })).body.error.code, 'ALREADY_PAID');

    const gone = await order(shop);
    await api('PATCH', `/api/admin/orders/${gone.id}/status`, { token: shop.token, body: { status: 'cancelled' } });
    assert.equal((await give(shop, gone, 'amount', 10)).body.error.code, 'ORDER_CANCELLED');
  });

  it('is what gets paid, shows on both bills and in the reports, and records who gave it', async () => {
    const own = await restaurant('Report Cafe');
    const o = await order(own);
    await give(own, o, 'amount', 50);
    const paid = (await api('POST', `/api/admin/orders/${o.id}/cash-payment`, { token: own.token })).body.data;
    const money = await db.query(`SELECT amount_paise FROM payments WHERE order_id = $1 AND status = 'paid'`, [o.id]);
    assert.deepEqual(money.rows.map((r) => r.amount_paise), [22575]);

    const pdf = await api('GET', `/api/admin/orders/${o.id}/receipt.pdf`, { token: own.token });
    assert.equal(pdf.status, 200);
    const { billDocument, billOfOrder } = await import('../../admin/src/lib/billSlip.js');
    const slip = billDocument(billOfOrder(paid), { name: 'Report Cafe', tax_percent: 5 });
    for (const said of ['<span>Sub Total</span><span>265.00</span>', '<span>Discount</span><span>-50.00</span>', 'Tax (5%)', '<b>225.75</b>']) assert.ok(slip.includes(said), said);

    const csv = (await api('GET', '/api/admin/reports/orders.csv', { token: own.token })).body.toString('utf8');
    assert.match(csv, /Subtotal,Discount,Tax,Total/);
    assert.match(csv, /265\.00,50\.00,10\.75,225\.75/);
    const summary = (await api('GET', '/api/admin/reports/summary', { token: own.token })).body.data;
    assert.deepEqual([summary.sales.subtotal, summary.sales.discount, summary.sales.tax, summary.sales.total], [265, 50, 10.75, 225.75]);
    assert.equal((await api('GET', '/api/admin/reports/report.pdf', { token: own.token })).status, 200);

    const log = await db.query(`SELECT actor, detail FROM audit_events WHERE order_id = $1 AND event = 'order.discount'`, [o.id]);
    assert.equal(log.rows[0].actor, `${own.slug}@mezmitra.test`);
    assert.equal(log.rows[0].detail.discount, 50);
  });
});

describe('a discount on a table bill', () => {
  let shop;
  before(async () => {
    shop = await restaurant('Table Cafe');
  });
  const bill = async () => (await api('GET', `/api/admin/tables/${shop.table.id}/bill`, { token: shop.token })).body.data;

  it('is shared over the orders so the parts add up exactly, and the cash settles what is left', async () => {
    await order(shop);
    await order(shop, [[shop.chai, 1]]);
    const before = await bill();
    assert.deepEqual([before.subtotal, before.discount, before.total], [298, 0, 312.9]);

    const stale = await api('POST', `/api/admin/tables/${shop.table.id}/discount`, { token: shop.token, body: { type: 'amount', value: 100, order_ids: [before.orders[0].id] } });
    assert.equal(stale.body.error.code, 'BILL_CHANGED');
    assert.equal((await bill()).discount, 0);

    const ids = before.orders.map((o) => o.id);
    const given = await api('POST', `/api/admin/tables/${shop.table.id}/discount`, { token: shop.token, body: { type: 'amount', value: 100, order_ids: ids } });
    assert.equal(given.status, 200);
    const now = await bill();
    assert.equal(now.discount, 100);
    assert.equal(now.total, Math.round(now.orders.reduce((n, o) => n + o.total * 100, 0)) / 100);
    assert.equal(Math.round(now.total * 100), Math.round((now.subtotal - now.discount + now.tax) * 100));

    assert.equal((await api('DELETE', `/api/admin/tables/${shop.table.id}/discount`, { token: shop.token })).status, 200);
    assert.deepEqual([(await bill()).discount, (await bill()).total], [0, 312.9]);

    await api('POST', `/api/admin/tables/${shop.table.id}/discount`, { token: shop.token, body: { type: 'percent', value: 10 } });
    const toPay = await bill();
    const settled = await api('POST', `/api/admin/tables/${shop.table.id}/settle`, { token: shop.token, body: { method: 'cash', order_ids: ids } });
    assert.equal(settled.body.data.total, toPay.total);
    const nothing = await api('POST', `/api/admin/tables/${shop.table.id}/discount`, { token: shop.token, body: { type: 'amount', value: 1 } });
    assert.equal(nothing.body.error.code, 'NOTHING_TO_PAY');
  });
});

describe('a discount while the diner is paying online', () => {
  let shop;
  before(async () => {
    shop = await restaurant('Online Cafe');
  });

  it('waits while a payment page was just opened', async () => {
    const o = await order(shop);
    await checkout(o);
    assert.equal((await give(shop, o, 'amount', 50)).body.error.code, 'PAYMENT_IN_PROGRESS');
    await age(o);
    assert.equal((await give(shop, o, 'amount', 50)).status, 200);
  });

  it('finds a payment that has already arrived, and changes nothing', async () => {
    const o = await order(shop);
    const page = await checkout(o);
    await age(o);
    page.pay('captured');
    assert.equal((await give(shop, o, 'amount', 50)).body.error.code, 'PAID_ONLINE');
    const now = (await api('GET', `/api/admin/orders/${o.id}`, { token: shop.token })).body.data;
    assert.deepEqual([now.payment_status, now.discount, now.total], ['paid', 0, 278.25]);
  });

  it('does not take money that is only held for the amount before the discount', async () => {
    const o = await order(shop);
    const page = await checkout(o);
    await age(o);
    await give(shop, o, 'amount', 50);
    page.pay('authorized');
    const taken = captures;
    const answer = await page.confirm();
    assert.equal(answer.body.error.code, 'PAYMENT_NOT_TAKEN');
    assert.equal(captures, taken, 'nothing was captured');
  });

  it('flags money already taken for the old amount, for staff to put right', async () => {
    const o = await order(shop);
    const page = await checkout(o);
    await age(o);
    await give(shop, o, 'amount', 50);
    page.pay('captured');
    assert.equal((await page.confirm()).status, 200);
    const flagged = (await api('GET', '/api/admin/orders/attention', { token: shop.token })).body.data.filter((a) => a.order_id === o.id);
    assert.deepEqual(flagged.map((a) => [a.kind, a.amount]), [['amount_differs', 278.25]]);
  });
});

describe('the kitchen says what is sold out', () => {
  let shop;
  let cook;
  before(async () => {
    shop = await restaurant('Busy Cafe');
    const email = 'cook.busy@mezmitra.test';
    assert.equal((await api('PUT', '/api/admin/kitchen-login', { token: shop.token, body: { email, password: PASSWORD } })).status, 200);
    cook = (await api('POST', '/api/auth/login', { body: { email, password: PASSWORD } })).body.data.token;
  });

  it('lists the dishes people can see, and switches one off and on for them', async () => {
    const listed = await api('GET', '/api/admin/kitchen-menu', { token: cook });
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.body.data.map((d) => [d.name, d.category, d.is_sold_out]), [['Thali', 'Food', false], ['Chai', 'Food', false]]);

    const out = await api('PATCH', `/api/admin/kitchen-menu/${shop.chai.id}`, { token: cook, body: { sold_out: true } });
    assert.deepEqual([out.status, out.body.data.is_sold_out], [200, true]);
    const menu = (await api('GET', `/api/public/t/${shop.qr}`)).body.data;
    assert.equal(menu.items.find((i) => i.id === shop.chai.id).is_sold_out, true);
    const refused = await api('POST', `/api/public/t/${shop.qr}/orders`, { body: { items: [{ item_id: shop.chai.id, quantity: 1, option_ids: [] }], note: '' } });
    assert.equal(refused.body.error.code, 'ITEM_UNAVAILABLE');

    await api('PATCH', `/api/admin/kitchen-menu/${shop.chai.id}`, { token: cook, body: { sold_out: false } });
    await order(shop, [[shop.chai, 1]]);
  });

  it('changes nothing else, and nobody else’s menu', async () => {
    const path = `/api/admin/kitchen-menu/${shop.thali.id}`;
    assert.equal((await api('PATCH', path, { token: cook, body: { sold_out: true, price: 1 } })).status, 400);
    assert.equal((await api('PATCH', path, { token: cook, body: {} })).status, 400);
    assert.equal((await api('PATCH', `/api/admin/items/${shop.thali.id}`, { token: cook, body: { price: 1 } })).status, 403);
    assert.equal((await api('GET', '/api/admin/items', { token: cook })).status, 403);
    const o = await order(shop);
    assert.equal((await api('POST', `/api/admin/orders/${o.id}/discount`, { token: cook, body: { type: 'amount', value: 10 } })).status, 403);
    assert.equal((await api('POST', `/api/admin/tables/${shop.table.id}/discount`, { token: cook, body: { type: 'amount', value: 10 } })).status, 403);
    const other = await restaurant('Next Door');
    assert.equal((await api('PATCH', `/api/admin/kitchen-menu/${other.chai.id}`, { token: cook, body: { sold_out: true } })).status, 404);
    assert.equal((await api('PATCH', '/api/admin/kitchen-menu/abc', { token: shop.token, body: { sold_out: true } })).status, 404);

    // A dish the restaurant switched off is not on the kitchen's list.
    await api('PATCH', `/api/admin/items/${shop.thali.id}`, { token: shop.token, body: { is_active: false } });
    assert.deepEqual((await api('GET', '/api/admin/kitchen-menu', { token: cook })).body.data.map((d) => d.name), ['Chai']);
  });
});
