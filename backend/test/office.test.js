// Office buildings: a QR code in each office, by wing and floor. Orders work as in a restaurant (to the kitchen at once, cash on
// delivery or online, an office's unpaid orders paid together) and are brought to the office.
process.env.NODE_ENV = 'test';
delete process.env.DATABASE_URL;
process.env.PAYMENT_METHODS = 'cash,razorpay,phonepe';

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const { config } = await import('../src/config.js');
const { createDb } = await import('../src/db.js');
const { migrate } = await import('../src/migrate.js');
const { createApp } = await import('../src/app.js');
const { createRestaurantAccount } = await import('../src/lib/accounts.js');
const { signToken } = await import('../src/middleware/auth.js');

const PASSWORD = 'a-long-enough-password';

let db;
let server;
let base;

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
  return { status: res.status, body: payload };
}
const api = (method, path, options) => call(base, method, path, options);

/** A business of the given type with one dish and no places yet. */
async function business(name, venue = 'office') {
  const vendor = await createRestaurantAccount(db, { name, email: `${name.toLowerCase().replace(/\W+/g, '.')}@mezmitra.test`, password: PASSWORD, venue_type: venue });
  const token = signToken(vendor.id);
  const category = (await api('POST', '/api/admin/categories', { token, body: { name: 'Tea' } })).body.data;
  const item = (await api('POST', '/api/admin/items', { token, body: { category_id: category.id, name: 'Cutting Chai', price: 15 } })).body.data;
  return { vendor, token, item };
}

const addOffices = (shop, body) => api('POST', '/api/admin/tables/bulk-offices', { token: shop.token, body });
const places = async (shop) => (await api('GET', '/api/admin/tables', { token: shop.token })).body.data;
const placeOf = async (shop, number) => (await places(shop)).find((t) => t.number === number);
const qrOf = (table) => table.qr_url.split('/').pop();

const order = (shop, qr, body = {}, quantity = 2) =>
  api('POST', `/api/public/t/${qr}/orders`, {
    body: { items: [{ item_id: shop.item.id, quantity, option_ids: [] }], note: '', ...body },
    headers: { 'Idempotency-Key': `k-${Math.random()}` },
  });

before(async () => {
  db = await createDb({ pgliteDir: 'memory' });
  await migrate(db, { log: () => {} });
  server = await listen(createApp({ db, rateLimits: false }));
  base = urlOf(server);
});

after(async () => {
  await new Promise((r) => server.close(r));
});

describe('offices made a block at a time', () => {
  it('numbers a building with one wing by floor: 101 … 1004', async () => {
    const shop = await business('One Wing Tower');
    const done = await addOffices(shop, { floor_from: 1, floor_to: 10, per_floor: 4 });
    assert.equal(done.status, 201);
    assert.deepEqual(done.body.data, { created: 40, already_there: 0 });
    const all = await places(shop);
    assert.equal(all.length, 40);
    assert.deepEqual([...new Set(all.map((t) => t.area))], ['Main wing']);
    for (const number of ['101', '104', '1001', '1004']) assert.ok(all.some((t) => t.number === number), number);
    assert.equal(new Set(all.map((t) => t.qr_url)).size, 40, 'each office has its own link');
  });

  it('puts the wing first when there are several, and counts the ground floor as G', async () => {
    const shop = await business('Two Wing Park');
    const done = await addOffices(shop, { wings: ['a', 'B'], floor_from: 0, floor_to: 9, per_floor: 10 });
    assert.equal(done.status, 201);
    assert.equal(done.body.data.created, 200);
    const all = await places(shop);
    assert.deepEqual([...new Set(all.map((t) => t.area))].sort(), ['Wing A', 'Wing B']);
    assert.equal(all.find((t) => t.number === 'A-G01').area, 'Wing A');
    assert.equal(all.find((t) => t.number === 'B-910').area, 'Wing B');
    // Adding again, a floor higher up, leaves what is there as it is.
    const more = await addOffices(shop, { wings: ['A', 'B'], floor_from: 9, floor_to: 10, per_floor: 10 });
    assert.deepEqual(more.body.data, { created: 20, already_there: 20 });
    // The stickers of one wing, in the order people count them.
    const sheet = (await api('GET', '/api/admin/tables/qr-sheet?area=Wing%20A', { token: shop.token })).body.data;
    assert.equal(sheet.length, 110);
    assert.deepEqual([sheet[0].number, sheet[10].number, sheet.at(-1).number], ['A-101', 'A-201', 'A-G10']);
  });

  it('refuses a block that makes no sense or is too big, and businesses that are not buildings', async () => {
    const shop = await business('Careful Tower');
    for (const body of [
      { floor_from: 5, floor_to: 1, per_floor: 4 },
      { floor_from: 1, floor_to: 2, per_floor: 0 },
      { floor_from: 1, floor_to: 2, per_floor: 100 },
      { wings: ['TOOLONG'], floor_from: 1, floor_to: 2, per_floor: 2 },
      { wings: ['A', 'B', 'C'], floor_from: 1, floor_to: 11, per_floor: 20 },
    ]) {
      assert.equal((await addOffices(shop, body)).status, 400, JSON.stringify(body));
    }
    assert.equal((await places(shop)).length, 0);
    const cafe = await business('Just A Cafe', 'restaurant');
    const refused = await addOffices(cafe, { floor_from: 1, floor_to: 2, per_floor: 2 });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, 'NOT_A_BUILDING');
    // A building has no rows of seats.
    const seats = await api('POST', '/api/admin/tables/bulk', { token: shop.token, body: { area: 'Screen 1', row_from: 'A', row_to: 'A', seat_from: 1, seat_to: 2 } });
    assert.equal(seats.body.error.code, 'NOT_A_THEATRE');
  });

  it('removes a whole wing, but not while it has unfinished orders', async () => {
    const shop = await business('Moving Tower');
    await addOffices(shop, { wings: ['A', 'B'], floor_from: 1, floor_to: 1, per_floor: 2 });
    const placed = (await order(shop, qrOf(await placeOf(shop, 'A-101')))).body.data;
    const remove = (area) => api('POST', '/api/admin/tables/remove-area', { token: shop.token, body: { area } });
    const busy = await remove('Wing A');
    assert.equal(busy.status, 409);
    assert.equal(busy.body.error.code, 'WING_BUSY');
    assert.deepEqual((await remove('Wing B')).body.data, { removed: 2 });
    assert.equal((await places(shop)).length, 2);
    assert.ok(placed.number);
    assert.equal((await remove('Wing Z')).status, 404);
  });
});

describe('ordering from an office', () => {
  let shop;
  let office;
  let qr;

  before(async () => {
    shop = await business('Tea Point');
    await addOffices(shop, { wings: ['A'], floor_from: 3, floor_to: 3, per_floor: 2 });
    office = await placeOf(shop, 'A-301');
    qr = qrOf(office);
  });

  it('shows the building as one, and asks for no table code', async () => {
    await api('PATCH', '/api/admin/vendor', { token: shop.token, body: { table_code_mode: 'required' } });
    const menu = (await api('GET', `/api/public/t/${qr}`)).body.data;
    assert.equal(menu.vendor.venue_type, 'office');
    assert.equal(menu.table.number, 'A-301');
    assert.equal(menu.table.code_mode, 'off');
    assert.equal(menu.payment_options.cash, true);
    await api('PATCH', '/api/admin/vendor', { token: shop.token, body: { table_code_mode: 'off' } });
  });

  it('sends the order to the kitchen at once, whichever way it will be paid', async () => {
    const placed = await order(shop, qr, { pay_pref: 'counter' });
    assert.equal(placed.status, 201);
    assert.equal(placed.body.data.awaiting_payment, false);
    assert.equal(placed.body.data.payment_status, 'unpaid');
    const open = (await api('GET', '/api/admin/orders?status=active', { token: shop.token })).body.data;
    assert.deepEqual(open.map((o) => [o.table_number, o.awaiting_payment]), [['A-301', false]]);
  });

  it('adds up the unpaid orders of an office into one bill, paid together', async () => {
    assert.equal((await order(shop, qr, {}, 1)).status, 201);
    const bill = (await api('GET', `/api/admin/tables/${office.id}/bill`, { token: shop.token })).body.data;
    assert.equal(bill.table_number, 'A-301');
    assert.equal(bill.count, 2);
    assert.equal(bill.subtotal, 45);
    const paid = await api('POST', `/api/admin/tables/${office.id}/settle`, { token: shop.token, body: { method: 'cash', order_ids: bill.orders.map((o) => o.id) } });
    assert.equal(paid.status, 200);
    assert.equal(paid.body.data.settled, 2);
  });

  it('calls staff to an office, or asks for its bill', async () => {
    for (const kind of ['waiter', 'bill']) assert.equal((await api('POST', `/api/public/t/${qr}/requests`, { body: { kind } })).status, 201);
  });

  it('says "Office" in the sales spreadsheet', async () => {
    const csv = (await api('GET', '/api/admin/reports/orders.csv', { token: shop.token })).body.toString('utf8');
    assert.match(csv.split('\n')[0], /,Office,/);
  });
});

describe('request limits when a building shares one internet address', () => {
  let guarded;
  let root;

  before(async () => {
    guarded = await listen(createApp({ db }));
    root = urlOf(guarded);
  });

  after(async () => {
    await new Promise((r) => guarded.close(r));
  });

  it('takes more than 60 orders a minute from one address, counted per office', async () => {
    const shop = await business('Busy Tower');
    await addOffices(shop, { floor_from: 1, floor_to: 1, per_floor: 7 });
    const links = (await places(shop)).map(qrOf);
    const statuses = await Promise.all(
      Array.from({ length: 63 }, (_, i) =>
        call(root, 'POST', `/api/public/t/${links[i % 7]}/orders`, {
          body: { items: [{ item_id: shop.item.id, quantity: 1, option_ids: [] }], note: '' },
          headers: { 'Idempotency-Key': `rush-${i}-key` },
        }).then((r) => r.status),
      ),
    );
    assert.deepEqual([...new Set(statuses)], [201]);
  });
});

describe('what staff hear and print for a building', () => {
  it('reads an office by its wing and number', async () => {
    const { orderSentence, requestSentence } = await import('../../admin/src/lib/orderAlert.js');
    const placed = { table_number: 'A-101', total_quantity: 1, payment_status: 'unpaid', items: [{ name: 'Cutting Chai', quantity: 2 }] };
    assert.equal(orderSentence(placed, 'en', { office: true }), 'New order. Office A 101. 2 Cutting Chai.');
    assert.match(orderSentence(placed, 'hi', { office: true }), /^नया ऑर्डर आया है। ऑफिस ए 101। 2 /);
    assert.equal(orderSentence({ table_number: 'B-G03', total_quantity: 0 }, 'en', { office: true }), 'New order. Office B G 3.');
    assert.equal(requestSentence({ table_number: '1204', kind: 'waiter' }, 'en', { office: true }), 'Office 1204 is calling staff.');
    assert.equal(requestSentence({ table_number: 'B-205', kind: 'bill' }, 'en', { office: true }), 'Office B 205 wants the bill.');
    assert.equal(requestSentence({ table_number: 'B-205', kind: 'bill' }, 'hi', { office: true }), 'ऑफिस बी 205 पर बिल माँगा है।');
  });

  it('prints "OFFICE" on the slip and "Office" on the bill', async () => {
    const { orderSlipDocument } = await import('../../admin/src/lib/orderSlip.js');
    const placed = { number: 7, table_number: 'A-101', created_at: new Date().toISOString(), payment_status: 'unpaid', items: [{ name: 'Poha', quantity: 2 }] };
    assert.match(orderSlipDocument([placed], { venueType: 'office' }), /<strong>OFFICE A-101<\/strong>/);
    const { billDocument, billOfOrder } = await import('../../admin/src/lib/billSlip.js');
    const bill = billOfOrder({ ...placed, items: [{ name: 'Poha', quantity: 2, line_total: 80, options: [] }], subtotal: 80, discount: 0, tax: 0, total: 80, payment_method: 'cash' });
    assert.match(billDocument(bill, { name: 'Tea Point', venue_type: 'office' }), /<div>Office: A-101<\/div>/);
  });

  it('puts 8 larger stickers on each sheet, and names the wing only when there are several', async () => {
    const { stickerSheetDocument, stickersPerPage } = await import('../../admin/src/lib/stickerSheet.js');
    assert.equal(stickersPerPage('office'), 8);
    assert.equal(stickersPerPage('theatre'), 24);
    const sheet = (area) => stickerSheetDocument(Array.from({ length: 17 }, (_, i) => ({ number: `${101 + i}`, area, svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' })), { name: 'Tea Point', venueType: 'office' });
    assert.equal(sheet('Wing A').match(/<section class="page">/g).length, 3);
    assert.ok(sheet('Wing A').includes('Wing A · Scan to order'));
    assert.ok(sheet('Main wing').includes('>Scan to order</p>'));
    assert.ok(!sheet('Main wing').includes('Main wing'));
  });

  it('reads the floor out of an office number, for the screen that lists them', async () => {
    const { floorOf, officeNumber } = await import('../../shared/venue.js');
    assert.deepEqual(['A-101', 'A-1205', '304', 'B-G03', 'Shop 12', 'Reception'].map(floorOf), ['1', '12', '3', 'G', '', '']);
    assert.equal(officeNumber('A', 12, 5), 'A-1205');
    assert.equal(officeNumber('', 0, 1), 'G01');
  });
});

describe('the platform owner adds an office building', () => {
  let owner;

  before(async () => {
    config.superAdminEmails.add('office.owner@mezmitra.test');
    owner = signToken((await createRestaurantAccount(db, { name: 'Platform', email: 'office.owner@mezmitra.test', password: PASSWORD })).id);
  });

  after(() => {
    config.superAdminEmails.delete('office.owner@mezmitra.test');
  });

  it('with a canteen sample menu when asked', async () => {
    const added = await api('POST', '/api/platform/restaurants', {
      token: owner,
      body: { name: 'Sample Canteen', email: 'sample.canteen@mezmitra.test', password: PASSWORD, venue_type: 'office', starter_menu: true },
    });
    assert.equal(added.status, 201);
    assert.equal(added.body.data.venue_type, 'office');
    assert.equal(added.body.data.items, 11);
    const record = (await api('GET', '/api/platform/activity?action=create&q=sample.canteen', { token: owner })).body.data;
    assert.equal(record[0].detail.venue_type, 'office');
  });
});
