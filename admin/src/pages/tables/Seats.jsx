import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/Button.jsx';
import { Card, PageHeader } from '../../components/Card.jsx';
import ConfirmDialog from '../../components/ConfirmDialog.jsx';
import { Alert, EmptyState, ErrorState } from '../../components/EmptyState.jsx';
import FilterSelect from '../../components/FilterSelect.jsx';
import { OrdersIcon, PencilIcon, PlusIcon, PrinterIcon, QrIcon, TableIcon, TrashIcon } from '../../components/icons.jsx';
import ListSkeleton from '../../components/ListSkeleton.jsx';
import Modal from '../../components/Modal.jsx';
import SearchBox from '../../components/SearchBox.jsx';
import StatTile from '../../components/StatTile.jsx';
import { useToast } from '../../components/Toast.jsx';
import { api } from '../../lib/api.js';
import { cx } from '../../lib/cx.js';
import { formatNumber, plural } from '../../lib/format.js';
import { useDocumentTitle, useQuery } from '../../lib/hooks.js';
import { byNumber, firstScreen, rowOf } from '../../lib/seats.js';
import BulkSeatsModal from './BulkSeatsModal.jsx';
import QrModal from './QrModal.jsx';
import TableFormModal from './TableFormModal.jsx';

const stateOf = (seat) => (!seat.is_active ? 'off' : seat.open_orders > 0 ? 'busy' : 'free');
const LOOK = {
  free: 'border-black/10 bg-white text-slate-700 hover:border-brand-400',
  busy: 'border-brand-500 bg-brand-100/70 font-bold text-brand-800 hover:bg-brand-100',
  off: 'border-dashed border-slate-300 bg-slate-100 text-slate-400 line-through hover:border-slate-400',
};

/** A theatre's seats, screen by screen and row by row. A seat with an order on the way is coloured; pressing a seat shows what can be done with it. */
export default function Seats() {
  useDocumentTitle('Seats');
  const toast = useToast();
  const q = useQuery(() => api('/api/admin/tables'), [], { interval: 10_000 });
  const [screen, setScreen] = useState('');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false); // a block of seats
  const [editing, setEditing] = useState(null); // null | 'new' | seat
  const [openId, setOpenId] = useState(null);
  const [qrFor, setQrFor] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [removing, setRemoving] = useState(false);

  const all = q.data;
  const screens = useMemo(() => [...new Set((all ?? []).map((t) => t.area))].sort(byNumber), [all]);
  const current = screens.includes(screen) ? screen : firstScreen(screens);
  const here = useMemo(() => (all ?? []).filter((t) => t.area === current).sort((a, b) => byNumber(a.number, b.number)), [all, current]);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    const found = term ? here.filter((t) => t.number.toLowerCase().includes(term)) : here;
    const byRow = new Map();
    for (const seat of found) {
      const row = rowOf(seat.number);
      if (!byRow.has(row)) byRow.set(row, []);
      byRow.get(row).push(seat);
    }
    return [...byRow].sort(([a], [b]) => byNumber(a, b));
  }, [here, search]);
  const open = (all ?? []).find((t) => t.id === openId);
  const busy = here.filter((t) => t.open_orders > 0).length;

  return (
    <div className="@container">
      <PageHeader
        title="Seats"
        description="Every seat has its own QR code for ordering."
        actions={
          <>
            <Link to="/tables/qr" className="inline-flex h-10 items-center gap-2 rounded-xl border border-black/10 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              <PrinterIcon size={16} /> Print stickers
            </Link>
            <Button variant="secondary" onClick={() => setEditing('new')}>
              Add one seat
            </Button>
            <Button icon={PlusIcon} onClick={() => setAdding(true)}>
              Add seats
            </Button>
          </>
        }
      />

      {q.loading && (
        <Card>
          <ListSkeleton label="Loading seats" rows={4} />
        </Card>
      )}
      {!q.loading && !all && (
        <Card>
          <ErrorState error={q.error} onRetry={q.reload} title="Couldn't load the seats" />
        </Card>
      )}
      {all && q.error && (
        <div className="mb-3">
          <Alert tone="warning">Couldn&rsquo;t refresh the seats: {q.error.message}</Alert>
        </div>
      )}
      {all && all.length === 0 && (
        <Card>
          <EmptyState
            icon={TableIcon}
            title="No seats yet"
            message="Add the seats of a screen, then print a sticker for each so people can order from where they sit."
            action={
              <Button icon={PlusIcon} onClick={() => setAdding(true)}>
                Add seats
              </Button>
            }
          />
        </Card>
      )}

      {all && all.length > 0 && (
        <>
          <div className="mb-4 grid grid-cols-3 gap-2 @xl:gap-3">
            <StatTile label="Screens" value={formatNumber(screens.length)} />
            <StatTile label="Seats here" value={formatNumber(here.length)} note={`${formatNumber(all.length)} in all`} />
            <StatTile label="With an order" value={formatNumber(busy)} />
          </div>
          <div className="mb-3 flex flex-col gap-3 @xl:flex-row">
            <SearchBox value={search} onChange={setSearch} placeholder="Search by seat number" label="Search seats" className="@xl:max-w-md" />
            <FilterSelect className="@xl:w-48" label="Screen" value={current} onChange={(e) => setScreen(e.target.value)}>
              {screens.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </FilterSelect>
            <Button variant="danger-outline" icon={TrashIcon} onClick={() => setRemoving(true)} className="@xl:ml-auto">
              Remove screen
            </Button>
          </div>

          <Card className="p-3 sm:p-4">
            {rows.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">No seat matches.</p>
            ) : (
              <ul className="space-y-2">
                {rows.map(([row, seats]) => (
                  <li key={row} className="flex items-start gap-2">
                    <span className="w-6 shrink-0 pt-2 text-center text-sm font-bold text-slate-400" aria-hidden="true">
                      {row}
                    </span>
                    <ul className="flex min-w-0 flex-1 flex-wrap gap-1.5" aria-label={row ? `Row ${row}` : 'Seats'}>
                      {seats.map((seat) => (
                        <li key={seat.id}>
                          <button
                            type="button"
                            onClick={() => setOpenId(seat.id)}
                            aria-label={`Seat ${seat.number}${seat.open_orders ? `, ${plural(seat.open_orders, 'open order')}` : ''}${seat.is_active ? '' : ', switched off'}`}
                            className={cx('h-9 min-w-14 rounded-lg border px-2 text-xs font-semibold tabular-nums transition-colors', LOOK[stateOf(seat)])}
                          >
                            {seat.number}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-500">Coloured seats have an order on the way. Crossed-out seats are switched off.</p>
          </Card>
        </>
      )}

      {open && !qrFor && !editing && !deleting && (
        <Modal title={`Seat ${open.number}`} description={`${open.area}${open.is_active ? '' : ' · switched off'}`} size="sm" onClose={() => setOpenId(null)}>
          <div className="flex flex-col gap-2">
            {open.open_orders > 0 && (
              <Link to={`/orders?table=${open.id}`} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700">
                <OrdersIcon size={16} /> Show {plural(open.open_orders, 'open order')}
              </Link>
            )}
            <Button variant="secondary" size="lg" icon={QrIcon} onClick={() => setQrFor(open)}>
              QR code
            </Button>
            <Button variant="secondary" size="lg" icon={PencilIcon} onClick={() => setEditing(open)}>
              Edit seat
            </Button>
            <Button variant="danger-outline" size="lg" icon={TrashIcon} onClick={() => setDeleting(open)}>
              Delete seat
            </Button>
          </div>
        </Modal>
      )}

      {adding && (
        <BulkSeatsModal
          screen={current}
          onClose={() => setAdding(false)}
          onSaved={async (name) => {
            setScreen(name);
            await q.reload();
          }}
        />
      )}
      {editing && <TableFormModal table={editing === 'new' ? null : editing} screen={current} onClose={() => setEditing(null)} onSaved={q.reload} />}
      {qrFor && <QrModal table={qrFor} onClose={() => setQrFor(null)} onChanged={q.reload} />}

      <ConfirmDialog
        open={Boolean(deleting)}
        title={deleting ? `Delete seat ${deleting.number}?` : ''}
        message="Its QR code will stop working, so make sure the sticker is removed. This can’t be undone."
        confirmLabel="Delete seat"
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          await api(`/api/admin/tables/${deleting.id}`, { method: 'DELETE' });
          toast.success(`Seat ${deleting.number} deleted.`);
          setDeleting(null);
          setOpenId(null);
          await q.reload();
        }}
      />
      <ConfirmDialog
        open={removing}
        title={`Remove ${current} and its ${plural(here.length, 'seat')}?`}
        message="Every sticker of this screen stops working. Orders already placed stay in your history. This can’t be undone."
        confirmLabel="Remove screen"
        onCancel={() => setRemoving(false)}
        onConfirm={async () => {
          const done = await api('/api/admin/tables/remove-area', { method: 'POST', body: { area: current } });
          toast.success(`${current} removed (${plural(done.removed, 'seat')}).`);
          setRemoving(false);
          setScreen('');
          await q.reload();
        }}
      />
    </div>
  );
}
