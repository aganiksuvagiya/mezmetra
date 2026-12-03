import { isIP } from 'node:net';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { config } from '../config.js';

/**
 * The visitor's own address. Behind a CDN that puts it in a header of its own (CLIENT_IP_HEADER, for example Cloudflare's
 * `cf-connecting-ip`), that header; otherwise Express's `req.ip`, which TRUST_PROXY controls. The header is read only when it is
 * configured: set it only where every request really passes through the proxy that writes it, or a client could make one up.
 */
export function clientIp(req) {
  if (config.clientIpHeader) {
    const value = String(req.get(config.clientIpHeader) ?? '').trim();
    if (isIP(value)) return value;
  }
  return req.ip ?? '';
}

/** The address as a counter key (IPv6 addresses are grouped by network, so one machine cannot rotate through its own range). */
export const ipKey = (req) => ipKeyGenerator(clientIp(req));

/** Counts one more hit on `key` within a window, atomically. Returns { hits, resetAt }. */
export async function hit(db, key, windowMs) {
  const { rows } = await db.query(
    `INSERT INTO rate_limits AS r (key, hits, reset_at) VALUES ($1, 1, now() + make_interval(secs => $2))
     ON CONFLICT (key) DO UPDATE SET
       hits     = CASE WHEN r.reset_at <= now() THEN 1 ELSE r.hits + 1 END,
       reset_at = CASE WHEN r.reset_at <= now() THEN EXCLUDED.reset_at ELSE r.reset_at END
     RETURNING hits, reset_at`,
    [key, windowMs / 1000],
  );
  return { hits: Number(rows[0].hits), resetAt: new Date(rows[0].reset_at) };
}

/** Takes one hit back (an attempt that turned out to be legitimate). */
export const unhit = (db, key) => db.query(`UPDATE rate_limits SET hits = GREATEST(hits - 1, 0) WHERE key = $1`, [key]);

export const forget = (db, key) => db.query(`DELETE FROM rate_limits WHERE key = $1`, [key]);

/** Removes a counter and the ones kept under it (`key` and everything starting `key:`). */
export const forgetAll = (db, key) => db.query(`DELETE FROM rate_limits WHERE key = $1 OR starts_with(key, $1 || ':')`, [key]);

// Once the tries from everywhere together are used up, an address may still make this many: someone guessing from many addresses gets
// next to nothing, and cannot shut out the people the account or table belongs to.
const TRIES_AFTER_LOCK_FOR_A_NEW_ADDRESS = 3;

/**
 * Counts a try against `key` from this address and against `key` from everywhere, before the secret is looked at (so tries made at
 * once cannot slip past). Tries from an address that is locked already do not count against everyone else.
 * Returns { locked, undo } - `undo()` takes the counts back for a try that turns out to be right.
 */
export async function guardedTry(db, key, req, { windowMs, perAddress, inAll }) {
  const mine = `${key}:${ipKey(req)}`;
  const here = await hit(db, mine, windowMs);
  if (here.hits > perAddress) return { locked: true };
  const everywhere = await hit(db, key, windowMs);
  if (everywhere.hits > inAll && here.hits > TRIES_AFTER_LOCK_FOR_A_NEW_ADDRESS) return { locked: true };
  return { locked: false, mine, undo: () => Promise.all([unhit(db, mine), unhit(db, key)]) };
}

/** Removes counters whose window passed a while ago. */
export const sweepRateLimits = (db) => db.query(`DELETE FROM rate_limits WHERE reset_at < now() - interval '1 hour'`);

/** express-rate-limit's store interface on top of the same table. */
export class DbRateStore {
  constructor(db, name) {
    this.db = db;
    this.prefix = `${name}:`;
    this.localKeys = false;
    this.windowMs = 60_000;
  }

  init(options) {
    this.windowMs = options.windowMs;
  }

  async increment(key) {
    const { hits, resetAt } = await hit(this.db, this.prefix + key, this.windowMs);
    return { totalHits: hits, resetTime: resetAt };
  }

  async decrement(key) {
    // express-rate-limit does not wait for this one: a failure must not become an unhandled rejection, which would stop the server.
    try {
      await unhit(this.db, this.prefix + key);
    } catch (err) {
      console.warn('[rate-limit] could not take a try back:', err.message);
    }
  }

  async resetKey(key) {
    await forget(this.db, this.prefix + key);
  }
}

const tooMany = (_req, res) =>
  res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Please wait a moment and try again.' } });

const limiter = (options) =>
  rateLimit({ standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: ipKey, handler: tooMany, ...options });

// --- A theatre's crowd ------------------------------------------------------------------------------------------------------------
// In an interval a few hundred phones order within minutes, often through one shared address (the hall's Wi-Fi, or a mobile
// network that puts many phones behind one). Limits per address alone would turn most of them away. So a request that carries a
// theatre's seat link, order link or picture is counted differently: per seat or order, with a much higher ceiling per address.
// An office building is counted the same way: its offices often share one internet connection, and tea time is a rush too.
// Everything else (restaurants, and links that do not exist) keeps the per-address limits.

const LINKS = [
  ['link', /^\/t\/([a-f0-9]{32})(?:\/|$)/, `SELECT v.venue_type FROM dining_tables t JOIN vendors v ON v.id = t.vendor_id WHERE t.qr_token = $1`],
  ['link', /^\/orders\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i, `SELECT v.venue_type FROM orders o JOIN vendors v ON v.id = o.vendor_id WHERE o.public_token = $1`],
  ['picture', /^\/items\/(\d{1,18})\/photo$/, `SELECT v.venue_type FROM items i JOIN vendors v ON v.id = i.vendor_id WHERE i.id = $1`],
  ['picture', /^\/vendors\/(\d{1,18})\/logo$/, `SELECT venue_type FROM vendors WHERE id = $1`],
];
const KNOWN_FOR_MS = 60_000; // how long "is this link a theatre's?" is remembered
const KNOWN_MOST = 20_000;

/** For a request on the public routes: { kind: 'link' | 'picture', id } when it is a theatre's or a building's, otherwise null. */
function crowdFinder(db) {
  const known = new Map(); // path part -> { theatre, until }
  const lookUp = async (req) => {
    for (const [kind, pattern, sql] of LINKS) {
      const id = pattern.exec(req.path)?.[1];
      if (!id) continue;
      const key = `${kind}:${pattern.source.slice(0, 8)}:${id}`;
      let found = known.get(key);
      if (!found || found.until < Date.now()) {
        const { rows } = await db.query(sql, [id]);
        found = { theatre: rows[0]?.venue_type === 'theatre' || rows[0]?.venue_type === 'office', until: Date.now() + KNOWN_FOR_MS };
        if (known.size >= KNOWN_MOST) known.clear();
        known.set(key, found);
      }
      return found.theatre ? { kind, id } : null;
    }
    return null;
  };
  // Asked once per request, however many limits look.
  return (req) => (req.crowd ??= lookUp(req));
}

/** Several limits one after another; the first that is used up answers. */
const inTurn = (...handlers) => (req, res, next) => {
  const run = (i) => (err) => (err || i === handlers.length ? next(err) : handlers[i](req, res, run(i + 1)));
  run(0)();
};

/**
 * The limits, per visitor address. A restaurant's diners usually share one Wi-Fi address, so the limits for reading and for
 * asking "has my payment arrived?" leave room for many of them at once. A theatre's are counted per seat or order as well.
 */
export function createLimits(db) {
  const crowd = crowdFinder(db);
  const local = (windowMs, limit, extra = {}) => limiter({ windowMs, limit, ...extra });
  const shared = (name, windowMs, limit, extra = {}) => local(windowMs, limit, { store: new DbRateStore(db, name), ...extra });
  const notCrowd = { skip: async (req) => Boolean(await crowd(req)) };
  const crowdOnly = (kind) => ({ skip: async (req) => (await crowd(req))?.kind !== kind });
  const perLink = { ...crowdOnly('link'), keyGenerator: async (req) => `${ipKey(req)}|${(await crowd(req)).id}` };
  /** The usual limit per address; for a theatre, one per seat or order and a high ceiling per address instead. */
  const forDiners = (name, windowMs, { usual, theatreAddress, theatreLink }) =>
    inTurn(
      shared(name, windowMs, usual, notCrowd),
      shared(`${name}-theatre`, windowMs, theatreAddress, crowdOnly('link')),
      shared(`${name}-seat`, windowMs, theatreLink, perLink),
    );
  return {
    // Only failed sign-ins use up the allowance.
    loginLimiter: shared('login', 15 * 60_000, 20, { skipSuccessfulRequests: true }),
    // Password reset and password changes.
    accountLimiter: shared('account', 15 * 60_000, 20),
    orderLimiter: forDiners('order', 60_000, { usual: 60, theatreAddress: 600, theatreLink: 20 }),
    payLimiter: forDiners('pay', 60_000, { usual: 60, theatreAddress: 600, theatreLink: 20 }),
    checkLimiter: forDiners('check', 60_000, { usual: 300, theatreAddress: 1500, theatreLink: 60 }),
    // High volume and harmless: counted in memory, per instance.
    publicLimiter: inTurn(
      // First of all, before anything is looked up: no address gets more than this, so a flood cannot become database work.
      local(60_000, 24_000),
      local(60_000, 900, notCrowd),
      local(60_000, 6000, crowdOnly('link')),
      local(60_000, 120, perLink),
      local(60_000, 12_000, crowdOnly('picture')),
    ),
    webhookLimiter: local(60_000, 1200),
    // Checks inside the routes that count tries per account and per table (sign-in, table codes).
    guards: true,
  };
}

const passThrough = (_req, _res, next) => next();

/** The same names with nothing behind them (tests that are not about limits). */
export const noLimits = {
  ...Object.fromEntries(
    ['loginLimiter', 'accountLimiter', 'orderLimiter', 'payLimiter', 'checkLimiter', 'publicLimiter', 'webhookLimiter'].map((name) => [name, passThrough]),
  ),
  guards: false,
};
