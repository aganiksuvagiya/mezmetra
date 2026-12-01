import { LogoMark } from './icons.jsx';
import { cx } from '../lib/cx.js';

// Made-up orders from both kinds of business MezMitra serves.
const ORDERS = [
  { place: 'Table 4', what: '2× Masala Chai, 1× Bun Maska', total: '₹135', stage: 'New', tone: 'bg-brand-100 text-brand-800' },
  { place: 'Seat S1-F12', what: '1× Salted Popcorn, 2× Cold Drink', total: '₹350', stage: 'Preparing', tone: 'bg-sky-50 text-sky-700' },
  { place: 'Table 9', what: '1× Paneer Tikka', total: '₹220', stage: 'Ready', tone: 'bg-emerald-50 text-emerald-700' },
];

// Each thing comes in softly, one after the other. (`backwards` keeps it unseen until its turn.)
const APPEAR = 'motion-safe:animate-[pop-in_500ms_ease-out_backwards]';
const after = (ms) => ({ animationDelay: `${ms}ms` });

/** A drawing that reads as a QR code (it holds nothing): three corner squares and a fixed scatter of dots. */
function QrArt({ seed }) {
  let path = '';
  for (let y = 0; y < 21; y++) {
    for (let x = 0; x < 21; x++) {
      const inCorner = (x < 8 && y < 8) || (x > 12 && y < 8) || (x < 8 && y > 12);
      if (!inCorner && Math.imul((x * 73856093) ^ (y * 19349663) ^ (seed * 83492791), 2654435761) >>> 28 < 7) path += `M${x} ${y}h1v1h-1z`;
    }
  }
  for (const [x, y] of [[0, 0], [14, 0], [0, 14]]) path += `M${x} ${y}h7v7h-7zM${x + 1} ${y + 1}v5h5v-5zM${x + 2} ${y + 2}h3v3h-3z`;
  return (
    <svg viewBox="0 0 21 21" className="block w-full text-[#24100a]" shapeRendering="crispEdges">
      <path d={path} fill="currentColor" />
    </svg>
  );
}

// The two cards grow and shrink with the height of the window, so the panel does not make the page scroll.
const CARD = 'w-[clamp(9rem,21vh,11rem)] xl:w-[clamp(9rem,21vh,13rem)]';

/** The two places MezMitra puts a QR code, side by side: a restaurant's table card and a theatre's seat sticker. */
function PlaceCards() {
  return (
    <div aria-hidden="true" className="flex items-start justify-center gap-5 [@media(max-height:640px)]:hidden xl:gap-9">
      <div className={cx('-rotate-3', APPEAR)} style={after(100)}>
        <div className={cx('rounded-3xl bg-brand-600 p-4 text-center text-white shadow-xl shadow-[#6b3016]/25', CARD)}>
          <p className="text-[0.6875rem] font-bold uppercase tracking-[0.18em]">Restaurant</p>
          <p className="mt-1 text-3xl font-black tracking-tight">Table 4</p>
          <div className="mt-3 rounded-2xl bg-white p-3">
            <QrArt seed={3} />
          </div>
          <p className="mt-3 text-sm font-semibold">Scan to order</p>
        </div>
        {/* the foot of the stand */}
        <div className="mx-auto h-3 w-3/4 rounded-b-2xl bg-brand-900" />
      </div>

      <div className={cx('mt-7 rotate-3', APPEAR)} style={after(250)}>
        <div className={cx('overflow-hidden rounded-3xl bg-[#24100a] pt-4 text-center text-white shadow-xl shadow-[#6b3016]/25', CARD)}>
          <p className="text-[0.6875rem] font-bold uppercase tracking-[0.18em] text-amber-200">Theatre</p>
          <p className="mt-1 text-3xl font-black tracking-tight">S1-F12</p>
          <div className="mx-4 mt-3 rounded-2xl bg-white p-3">
            <QrArt seed={11} />
          </div>
          {/* a ticket's tear line, with a bite out of each side in the colour of the panel */}
          <div className="relative mt-4 border-t-2 border-dashed border-white/30">
            <span className="absolute -left-2.5 -top-[0.6875rem] size-5 rounded-full bg-[#f6ead9]" />
            <span className="absolute -right-2.5 -top-[0.6875rem] size-5 rounded-full bg-[#f6ead9]" />
          </div>
          <p className="py-3 text-sm font-semibold">Scan from your seat</p>
        </div>
      </div>
    </div>
  );
}

/** Orders from tables and seats arriving in one list; a short window leaves it out. */
function LiveOrders() {
  return (
    <div aria-hidden="true" className="rounded-2xl bg-white p-2 shadow-sm [@media(max-height:880px)]:hidden">
      <p className="flex items-center gap-2 px-3 py-1.5 text-xs font-semibold text-slate-500">
        <span className="size-2 rounded-full bg-emerald-500" /> Live orders
      </p>
      <ul>
        {ORDERS.map((order, i) => (
          <li key={order.place} className={cx('flex items-center gap-3 border-t border-slate-100 px-3 py-2.5 text-sm', APPEAR)} style={after(450 + i * 200)}>
            <span className="w-24 shrink-0 font-bold text-slate-900">{order.place}</span>
            <span className="min-w-0 flex-1 truncate text-slate-500">{order.what}</span>
            <span className="font-semibold tabular-nums text-slate-900">{order.total}</span>
            <span className={cx('w-20 shrink-0 rounded-full py-0.5 text-center text-xs font-semibold', order.tone)}>{order.stage}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The frame of the sign-in page: a sand-coloured brand panel on the left (wide screens only) and the form in a white card on the
 * right, both on the same light grey as the rest of the admin.
 */
export default function AuthLayout({ title, subtitle, children }) {
  return (
    <div className="min-h-dvh bg-[#eeeef0] p-3 lg:grid lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-3">
      <aside className="hidden overflow-hidden rounded-3xl bg-[#f6ead9] px-10 py-8 lg:flex lg:flex-col lg:justify-between lg:gap-6 xl:px-12 [@media(min-height:980px)]:py-12">
        <div className="flex items-center gap-3">
          <LogoMark size={44} />
          <span className="text-2xl font-extrabold tracking-tight text-slate-900">
            Mez<span className="text-brand-600">Mitra</span>
          </span>
        </div>

        <div>
          <h2 className="text-center text-5xl font-black leading-[1.05] tracking-tight text-[#2a140c] [@media(min-height:980px)]:xl:text-6xl">
            Every table.
            <br />
            <span className="text-brand-600">Every seat.</span>
          </h2>
          <p className="mx-auto mt-4 max-w-sm text-center text-base text-[#6b4a3a]">People scan and order from their own phone, and it lands on your screen.</p>
          <div className="mt-9 [@media(max-height:880px)]:mt-6">
            <PlaceCards />
          </div>
        </div>

        <LiveOrders />
      </aside>

      <main className="flex min-h-[calc(100dvh-1.5rem)] items-center justify-center py-6 lg:min-h-0 lg:py-0">
        <div className="w-full max-w-md rounded-2xl border border-black/[0.05] bg-white p-6 sm:p-8">
          <div className="mb-7 flex items-center gap-2.5 lg:hidden">
            <LogoMark size={36} />
            <span className="text-xl font-bold tracking-tight text-slate-900">
              Mez<span className="text-brand-600">Mitra</span>
            </span>
          </div>

          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-slate-600">{subtitle}</p>}
          {children}
        </div>
      </main>
    </div>
  );
}
