import { BellIcon, LogoMark, QrIcon, ReceiptIcon, TrendingIcon } from './icons.jsx';
import { cx } from '../lib/cx.js';

const FEATURES = [
  { icon: QrIcon, title: 'Scan and order', text: 'Diners order from their phone at the table' },
  { icon: ReceiptIcon, title: 'Bills and payments', text: 'Cash or online, with printed slips and bills' },
  { icon: TrendingIcon, title: 'Your day', text: 'Revenue and best sellers at a glance' },
];

const STAGES = ['Placed', 'Preparing', 'Ready'];
const SALES = [38, 52, 44, 66, 58, 81, 96]; // the little chart: seven made-up days

/** A still picture of what a restaurant sees (a new order, its progress, the day's takings), so the sign-in page shows the product. */
function ProductPreview() {
  return (
    <div aria-hidden="true" className="relative max-w-lg pb-24 pt-12 [@media(max-height:820px)]:pb-0 [@media(max-height:820px)]:pt-0 [@media(max-height:660px)]:hidden">
      <div className="w-[84%] rounded-2xl bg-white p-5 text-slate-900 shadow-2xl shadow-black/30">
        <div className="flex items-center justify-between gap-3">
          <p className="font-semibold">
            #12 <span className="font-normal text-slate-500">· Table T-04</span>
          </p>
          <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-semibold text-sky-700">Preparing</span>
        </div>
        <p className="mt-1 text-sm text-slate-500">2× Masala Chai, 1× Bun Maska</p>
        <div className="mt-4 grid grid-cols-3 gap-1.5">
          {STAGES.map((stage, i) => (
            <div key={stage}>
              <span className={cx('block h-1.5 rounded-full', i < 2 ? 'bg-brand-500' : 'bg-slate-200')} />
              <span className={cx('mt-1.5 block text-[0.6875rem] font-semibold', i < 2 ? 'text-slate-700' : 'text-slate-400')}>{stage}</span>
            </div>
          ))}
        </div>
        <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
          <span className="text-lg font-bold tabular-nums">₹135</span>
          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">Paid · Online</span>
        </div>
      </div>

      {/* The two small cards float over the corners; a short window shows the order alone. */}
      <div className="absolute right-0 top-0 flex items-center gap-3 rounded-2xl bg-white py-2.5 pl-3 pr-4 text-slate-900 shadow-xl shadow-black/25 motion-safe:animate-float [@media(max-height:820px)]:hidden">
        <span className="grid size-9 place-items-center rounded-xl bg-brand-500 text-white">
          <BellIcon size={18} />
        </span>
        <span>
          <span className="block text-sm font-semibold leading-tight">New order · Table 6</span>
          <span className="block text-xs text-slate-500">2 items · just now</span>
        </span>
      </div>

      <div className="absolute bottom-0 right-0 w-48 rounded-2xl bg-white p-4 text-slate-900 shadow-xl shadow-black/25 [@media(max-height:820px)]:hidden">
        <p className="text-xs font-medium text-slate-500">Today</p>
        <p className="text-xl font-bold tabular-nums">₹4,820</p>
        <div className="mt-2 flex h-9 items-end gap-1">
          {SALES.map((height, i) => (
            <span key={i} className={cx('flex-1 rounded-sm', i === SALES.length - 1 ? 'bg-brand-500' : 'bg-brand-200')} style={{ height: `${height}%` }} />
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * The frame of the sign-in page: a warm brand panel on the left (wide screens only) and the form in a white card on the right, both
 * floating on the same light grey as the rest of the admin.
 */
export default function AuthLayout({ title, subtitle, children }) {
  return (
    <div className="min-h-dvh bg-[#eeeef0] p-3 lg:grid lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-3">
      <aside className="relative hidden overflow-hidden rounded-3xl bg-gradient-to-br from-brand-700 via-brand-900 to-[#24100a] p-10 text-white lg:flex lg:flex-col lg:justify-between lg:gap-8 xl:p-12">
        {/* Soft light and a faint grid of dots, only for looks. */}
        <span aria-hidden="true" className="pointer-events-none absolute -right-28 -top-28 size-[26rem] rounded-full bg-brand-400/35 blur-3xl" />
        <span aria-hidden="true" className="pointer-events-none absolute -bottom-40 -left-24 size-[28rem] rounded-full bg-amber-300/15 blur-3xl" />
        <span aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-[0.1] [background-image:radial-gradient(white_1px,transparent_1px)] [background-size:22px_22px]" />

        <div className="relative flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <LogoMark size={44} />
            <span className="text-2xl font-extrabold tracking-tight">
              Mez<span className="text-brand-300">Mitra</span>
            </span>
          </div>
          <span className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-brand-100 ring-1 ring-inset ring-white/15">Back-office for restaurants</span>
        </div>

        <div className="relative">
          <h2 className="max-w-xl text-[2.75rem] font-extrabold leading-[1.08] tracking-tight xl:text-5xl">
            Table ordering that <span className="whitespace-nowrap bg-gradient-to-r from-amber-200 to-brand-300 bg-clip-text text-transparent">runs itself.</span>
          </h2>
          <div className="mt-8">
            <ProductPreview />
          </div>
        </div>

        <ul className="relative grid grid-cols-3 gap-3">
          {FEATURES.map(({ icon: Icon, title: name, text }) => (
            <li key={name} className="rounded-2xl bg-white/[0.07] p-4 ring-1 ring-inset ring-white/10">
              <span className="grid size-9 place-items-center rounded-xl bg-white/10 text-amber-200">
                <Icon size={18} />
              </span>
              <p className="mt-3 text-sm font-semibold leading-snug">{name}</p>
              <p className="mt-1 text-xs leading-relaxed text-brand-100/85">{text}</p>
            </li>
          ))}
        </ul>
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
