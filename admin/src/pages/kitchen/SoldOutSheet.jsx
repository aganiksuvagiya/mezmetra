import { useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../../components/Toast.jsx';
import { api } from '../../lib/api.js';
import { cx } from '../../lib/cx.js';

/**
 * The kitchen says what has run out. A sheet over the board with every dish people can see and a switch for each: off means sold
 * out, and nobody can order it until it is switched on again. `menu` is the query of /api/admin/kitchen-menu.
 */
export default function SoldOutSheet({ menu, look, onClose }) {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(() => new Set());
  const done = useRef(null);

  useEffect(() => {
    const before = document.activeElement;
    done.current?.focus(); // not the search box: that would bring up a tablet's keyboard
    const esc = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', esc);
      document.body.style.overflow = '';
      before?.focus?.();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const groups = useMemo(() => {
    const term = search.trim().toLowerCase();
    const found = (menu.data ?? []).filter((d) => d.name.toLowerCase().includes(term));
    const byCategory = new Map();
    for (const dish of found) {
      if (!byCategory.has(dish.category)) byCategory.set(dish.category, []);
      byCategory.get(dish.category).push(dish);
    }
    return [...byCategory];
  }, [menu.data, search]);

  const toggle = async (dish) => {
    if (busy.has(dish.id)) return;
    setBusy((s) => new Set(s).add(dish.id));
    try {
      await api(`/api/admin/kitchen-menu/${dish.id}`, { method: 'PATCH', body: { sold_out: !dish.is_sold_out } });
      toast.success(dish.is_sold_out ? `${dish.name} can be ordered again.` : `${dish.name} is marked sold out.`);
    } catch (e) {
      toast.error(e?.message || "That didn't work. Please try again.");
    } finally {
      await menu.reload();
      setBusy((s) => {
        const next = new Set(s);
        next.delete(dish.id);
        return next;
      });
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/45 sm:items-center sm:p-5" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="sold-out-title" className="kitchen flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl" data-look={look}>
        <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-4">
          <div>
            <h2 id="sold-out-title" className="text-[1.1875rem] font-bold tracking-[-0.02em]">
              Dishes
            </h2>
            <p className="k-l2 text-[0.8125rem]">Switch off what has run out.</p>
          </div>
          <button ref={done} type="button" onClick={onClose} className="k-blue px-1.5 py-2 text-[0.9375rem] font-semibold transition active:opacity-60">
            Done
          </button>
        </div>
        <div className="px-4 pb-3">
          <input
            type="search"
            name="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search dishes"
            aria-label="Search dishes"
            className="k-fill k-l1 h-10 w-full rounded-[0.625rem] border-0 px-3 text-[1rem] placeholder:text-[var(--k-label3)]"
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-5">
          {menu.loading && <p className="k-l2 py-10 text-center text-[0.9375rem]">Loading dishes…</p>}
          {!menu.loading && !menu.data && <p className="k-red py-10 text-center text-[0.9375rem]">Couldn&rsquo;t load the dishes. Close this and try again.</p>}
          {menu.data && groups.length === 0 && <p className="k-l2 py-10 text-center text-[0.9375rem]">No dish matches.</p>}
          {groups.map(([category, dishes]) => (
            <section key={category} className="mb-4">
              <h3 className="k-l2 mb-1.5 px-1 text-[0.75rem] font-semibold uppercase tracking-wide">{category}</h3>
              <ul className="k-card k-divide overflow-hidden rounded-xl">
                {dishes.map((dish) => (
                  <li key={dish.id}>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={!dish.is_sold_out}
                      aria-label={`${dish.name} can be ordered`}
                      disabled={busy.has(dish.id)}
                      onClick={() => toggle(dish)}
                      className="flex min-h-[3.25rem] w-full items-center justify-between gap-3 px-4 py-2 text-left transition active:opacity-60 disabled:opacity-50"
                    >
                      <span className="min-w-0">
                        <span className={cx('block break-words text-[1rem] font-semibold leading-snug', dish.is_sold_out && 'k-l3')}>{dish.name}</span>
                        {dish.is_sold_out && <span className="k-red block text-[0.8125rem] font-semibold">Sold out</span>}
                      </span>
                      <span aria-hidden="true" className={cx('relative h-[1.9375rem] w-[3.1875rem] shrink-0 rounded-full transition-colors', dish.is_sold_out ? 'k-fill' : 'k-bg-green')}>
                        <span className={cx('absolute left-0.5 top-0.5 size-[1.6875rem] rounded-full bg-white shadow transition-transform', !dish.is_sold_out && 'translate-x-[1.25rem]')} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
