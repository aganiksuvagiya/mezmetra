import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useToast } from '../components/Toast.jsx';
import { useAuth } from './AuthContext.jsx';
import { api, apiPage } from '../lib/api.js';
import { formatMoney } from '../lib/format.js';
import { useQuery } from '../lib/hooks.js';
import { announceOrders, announceRequests, audioRunning, playOrderChime, readSoundPref, soundSupported, speakSample, voiceActive, unlockAudio, writeSoundPref } from '../lib/orderAlert.js';
import { printOrderSlips, readAutoSlip } from '../lib/orderSlip.js';
import { isOffice, isTheatre, placeWord } from '../../../shared/venue.js';

const noop = () => {};
const LiveOrdersContext = createContext({
  count: null,
  orders: null,
  updatedAt: null,
  error: null,
  pending: 0,
  arrivals: 0,
  requests: [],
  notifications: [],
  resolveRequest: noop,
  reload: noop,
  sound: { supported: false, on: false, ready: false, toggle: noop },
});

export const useLiveOrders = () => useContext(LiveOrdersContext);

const POLL_MS = 8000;
const MOST_OPEN = 500; // the most open orders the API hands over at once

/**
 * Every open order, not just the latest page: in a rush the oldest ones are the ones that must not drop off the kitchen screen.
 * An API from before that limit was raised (while an update is rolling out, or after a rollback) is asked for the page it allows.
 */
const openOrders = () => {
  const page = (size) => apiPage('/api/admin/orders', { query: { status: 'active', per_page: size } });
  return page(MOST_OPEN).catch((error) => {
    if (error?.status !== 400) throw error;
    return page(50);
  });
};
const TITLE_COUNT = /^\(\d+\)\s/;

/**
 * Watches the restaurant's active (pending + accepted) orders every few seconds and tells the person about new ones,
 * wherever they are in the admin:
 *  - `count` feeds the badges, `pending` (orders waiting to be accepted) is shown in the browser tab title;
 *  - a chime plays and each new order is read out loud ("New order. Table 3. 2 items."), when the person switched sound on; a toast appears (except on the Orders page, which has its own),
 *    and a desktop notification is shown if the tab is in the background and the person allowed notifications;
 *  - a device told to print order slips prints one for each new order;
 *  - `arrivals` counts new orders seen so far, so the Orders page can refresh the moment one comes in.
 * Orders that already exist when the page opens never trigger an alert.
 */
export function LiveOrdersProvider({ children }) {
  const toast = useToast();
  const { vendor } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const q = useQuery(openOrders, [], {
    interval: POLL_MS,
    pollInBackground: true,
  });
  const rows = q.data?.data;
  const count = q.data ? Number(q.data.meta.total) : null;
  const pending = rows ? rows.filter((o) => o.status === 'pending').length : 0;

  // Diners calling the waiter / asking for the bill.
  // A kitchen login does not see the floor's waiter and bill calls (and the API would refuse them).
  const rq = useQuery(() => api('/api/admin/requests'), [], { interval: POLL_MS, pollInBackground: true, enabled: vendor?.role !== 'kitchen' });
  const requests = rq.data ?? [];

  // Everything that is waiting for staff right now, newest first: customers calling and orders to accept.
  // Each disappears by itself once it is dealt with, so this is a to-do list, not a history.
  const notifications = useMemo(() => {
    const list = requests.map((r) => ({ key: `request-${r.id}`, type: r.kind === 'bill' ? 'bill' : 'waiter', at: r.created_at, requestId: r.id, table: r.table_number }));
    for (const o of rows ?? []) {
      if (o.status === 'pending') list.push({ key: `order-${o.id}`, type: 'order', at: o.created_at, order: o });
    }
    return list.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }, [requests, rows]);

  const [soundOn, setSoundOn] = useState(readSoundPref);
  const [soundReady, setSoundReady] = useState(audioRunning);
  const [arrivals, setArrivals] = useState(0);

  const latest = useRef({});
  useEffect(() => {
    latest.current = { soundOn, soundReady, onOrdersPage: pathname.startsWith('/orders') || pathname.startsWith('/kitchen'), navigate, vendor };
  });

  // New orders: anything newer than the newest order we have already seen.
  const watch = useRef(null); // { seen: the ids met so far, since: when the latest order on the first load reached the kitchen }
  useEffect(() => {
    if (!rows) return;
    // When an order reached the kitchen: later than when it was placed if it first had to be paid for (a theatre's).
    const reached = (o) => Date.parse(o.queued_at ?? o.created_at);
    if (watch.current === null) {
      watch.current = { seen: new Set(rows.map((o) => o.id)), since: rows.reduce((max, o) => Math.max(max, reached(o)), 0) };
      return;
    }
    // New = not met before and in the kitchen since this screen started watching (an order placed early but paid just now counts).
    // Normally still pending; an order paid online is accepted by itself, so it counts too.
    const { seen, since } = watch.current;
    const fresh = rows.filter((o) => !seen.has(o.id) && reached(o) > since && (o.status === 'pending' || o.payment_status === 'paid'));
    for (const o of rows) seen.add(o.id);
    if (fresh.length === 0) return;

    setArrivals((n) => n + fresh.length);
    const text =
      fresh.length === 1
        ? `New order #${fresh[0].number} from ${placeWord(latest.current.vendor?.venue_type).toLowerCase()} ${fresh[0].table_number} (${formatMoney(fresh[0].total)})`
        : `${fresh.length} new orders`;
    if (latest.current.soundOn) {
      if (voiceActive()) {
        playOrderChime(1);
        const venue = latest.current.vendor?.venue_type;
        setTimeout(() => announceOrders(fresh, { theatre: isTheatre(venue), office: isOffice(venue) }), 900); // let the chime finish first
      } else {
        playOrderChime();
      }
    }
    // The slip for the kitchen, where this device was told to print one. After the chime and the voice have started: the print
    // window holds up the page while it is open.
    if (readAutoSlip()) {
      const { name, timezone } = latest.current.vendor ?? {};
      setTimeout(() => printOrderSlips(fresh, { restaurant: name, timeZone: timezone, venueType: latest.current.vendor?.venue_type }), 2500);
    }
    // Opening the notification shows the order itself (one new order) or the orders list (several).
    const openIt = () => latest.current.navigate(fresh.length === 1 ? `/orders?order=${fresh[0].id}` : '/orders');
    if (!latest.current.onOrdersPage) toast.info(text, { action: { label: fresh.length === 1 ? 'View' : 'Open', onClick: openIt } });
    if (document.visibilityState !== 'visible' && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        const note = new Notification('New order', { body: text, tag: 'mezmitra-new-order' });
        note.onclick = () => {
          window.focus();
          openIt();
          note.close();
        };
      } catch {
        /* some browsers only show notifications from a service worker */
      }
    }
  }, [rows, toast]);

  // A new waiter / bill request: chime, read out, toast (everywhere: staff must not miss a customer waiting).
  const newestRequest = useRef(null);
  useEffect(() => {
    if (!rq.data) return;
    const newest = rq.data.reduce((max, r) => Math.max(max, r.id), 0);
    if (newestRequest.current === null) {
      newestRequest.current = newest;
      return;
    }
    const fresh = rq.data.filter((r) => r.id > newestRequest.current);
    newestRequest.current = Math.max(newestRequest.current, newest);
    if (fresh.length === 0) return;
    const venue = latest.current.vendor?.venue_type;
    const theatre = isTheatre(venue);
    const office = isOffice(venue);
    const text = fresh.map((r) => `${placeWord(venue)} ${r.table_number} ${r.kind === 'bill' ? 'wants the bill' : theatre || office ? 'is calling staff' : 'is calling the waiter'}`).join(' · ');
    if (latest.current.soundOn) {
      playOrderChime(1);
      if (voiceActive()) setTimeout(() => announceRequests(fresh, { theatre, office }), 900);
    }
    toast.info(text);
    if (document.visibilityState !== 'visible' && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification('Customer needs you', { body: text, tag: 'mezmitra-request' });
      } catch {
        /* some browsers only show notifications from a service worker */
      }
    }
  }, [rq.data, toast]);

  const resolveRequest = useCallback(
    async (id) => {
      await api(`/api/admin/requests/${id}/done`, { method: 'POST' });
      await rq.reload();
    },
    [rq],
  );

  // Browser tab title: "(2) Orders · MezMitra Admin". Pages set their own title, so re-apply the count whenever it changes.
  useEffect(() => {
    const titleEl = document.querySelector('title');
    const strip = () => document.title.replace(TITLE_COUNT, '');
    const apply = () => {
      const next = pending > 0 ? `(${pending}) ${strip()}` : strip();
      if (document.title !== next) document.title = next;
    };
    apply();
    if (!titleEl) return undefined;
    const observer = new MutationObserver(apply);
    observer.observe(titleEl, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      document.title = strip();
    };
  }, [pending]);

  // The sound switch. Turning it on is the click browsers require before they let a page play audio.
  const toggleSound = useCallback(async () => {
    const { soundOn: on, soundReady: ready } = latest.current;
    if (on && !ready) {
      // Switched on earlier, but the browser locked audio again after a reload: this click unlocks it.
      if (await unlockAudio()) setSoundReady(true);
      return;
    }
    if (on) {
      writeSoundPref(false);
      setSoundOn(false);
      return;
    }
    if (!(await unlockAudio())) {
      toast.error("This browser didn't allow sound. Click anywhere on the page and try again.");
      return;
    }
    writeSoundPref(true);
    setSoundOn(true);
    setSoundReady(true);
    playOrderChime(1);
    if (voiceActive()) setTimeout(() => speakSample(), 900);
    const place = placeWord(latest.current.vendor?.venue_type).toLowerCase();
    toast.success(voiceActive() ? `Sound is on. You'll hear a chime, the ${place} and the dishes for every new order.` : "Sound is on. You'll hear a chime for every new order.");
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  }, [toast]);

  // After a reload the choice is remembered, but audio is locked again until the first click or key press anywhere on the page.
  useEffect(() => {
    if (!soundOn || soundReady) return undefined;
    const unlock = async (event) => {
      if (event.target?.closest?.('[data-sound-toggle]')) return; // that button unlocks it itself
      if (await unlockAudio()) setSoundReady(true);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [soundOn, soundReady]);

  const value = useMemo(
    () => ({
      count,
      orders: rows ?? null, // the active orders themselves (newest 50), for the kitchen screen
      updatedAt: q.updatedAt,
      error: q.error,
      pending,
      arrivals,
      requests,
      notifications,
      resolveRequest,
      reload: q.reload,
      sound: { supported: soundSupported(), on: soundOn, ready: soundReady, toggle: toggleSound },
    }),
    [count, rows, q.updatedAt, q.error, pending, arrivals, requests, notifications, resolveRequest, q.reload, soundOn, soundReady, toggleSound],
  );
  return <LiveOrdersContext value={value}>{children}</LiveOrdersContext>;
}
