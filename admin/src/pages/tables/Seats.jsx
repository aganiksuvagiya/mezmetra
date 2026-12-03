import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/Button.jsx';
import { Card, PageHeader } from '../../components/Card.jsx';
import ConfirmDialog from '../../components/ConfirmDialog.jsx';
import { Alert, EmptyState, ErrorState } from '../../components/EmptyState.jsx';
import FilterSelect from '../../components/FilterSelect.jsx';
import { OrdersIcon, PencilIcon, PlusIcon, PrinterIcon, QrIcon, ReceiptIcon, TableIcon, TrashIcon } from '../../components/icons.jsx';
import ListSkeleton from '../../components/ListSkeleton.jsx';
import Modal from '../../components/Modal.jsx';
import SearchBox from '../../components/SearchBox.jsx';
import StatTile from '../../components/StatTile.jsx';
import { useToast } from '../../components/Toast.jsx';
import { api } from '../../lib/api.js';
import { cx } from '../../lib/cx.js';
import { formatNumber, plural } from '../../lib/format.js';
import { useDocumentTitle, useQuery } from '../../lib/hooks.js';
import { byFloor, byNumber, firstScreen, firstWing, rowOf } from '../../lib/seats.js';
import { useFmt } from '../../lib/useFmt.js';
import { usePlace } from '../../lib/usePlace.js';
import { floorOf } from '../../../../shared/venue.js';
import BulkOfficesModal from './BulkOfficesModal.jsx';
import BulkSeatsModal from './BulkSeatsModal.jsx';
import QrModal from './QrModal.jsx';
import TableBillModal from './TableBillModal.jsx';
import TableFormModal from './TableFormModal.jsx';

const stateOf = (seat) => (!seat.is_active ? 'off' : seat.open_orders > 0 ? 'busy' : 'free');
const LOOK = {
  free: 'border-black/10 bg-white text-slate-700 hover:border-brand-400',
  busy: 'border-brand-500 bg-brand-100/70 font-bold text-brand-800 hover:bg-brand-100',
  off: 'border-dashed border-slate-300 bg-slate-100 text-slate-400 line-through hover:border-slate-400',
};

// The same screen serves a theatre (seats by screen and row) and an office building (offices by wing and floor).
const SEATS = {
  title: 'Seats',
  one: 'seat',
  One: 'Seat',
  group: 'screen',
  Group: 'Screen',
  groups: 'Screens',
  here: 'Seats here',
  intro: 'Every seat has its own QR code for ordering.',
  empty: 'Add the seats of a screen, then print a sticker for each so people can order from where they sit.',
  lineOf: rowOf,
  byLine: byNumber,
  lineName: (row) => (row ? `Row ${row}` : 'Seats'),
  lineLabel: (row) => row,
  labelWidth: 'w-6',
  first: firstScreen,
  Block: BulkSeatsModal,
};
const OFFICES = {
  title: 'Offices',
  one: 'office',
  One: 'Office',
  group: 'wing',
  Group: 'Wing',
  groups: 'Wings',
  here: 'Offices here',
  intro: 'Every office has its own QR code for ordering.',
  empty: 'Add your offices wing by wing and floor by floor, then print a sticker for each so people can order from their office.',
  lineOf: floorOf,
  byLine: byFloor,
  lineName: (floor) => (floor === 'G' ? 'Ground floor' : floor ? `Floor ${floor}` : 'Other offices'),
  lineLabel: (floor) => (floor === 'G' ? 'Ground' : floor ? `Floor ${floor}` : 'Other'),
  labelWidth: 'w-16',
  first: firstWing,
  Block: BulkOfficesModal,
};

/** Many places at once, group by group. One with an order on the way is coloured; pressing it shows what can be done with it. */
export default function Seats() {
  const { office } = usePlace();
  const kind = office ? OFFICES : SEATS;
  const { Block } = kind;
  useDocumentTitle(kind.title);
  const toast = useToast();
  const fmt = useFmt();
  const [billFor, setBillFor] = useState(null); // an office's unpaid bill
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
  const current = screens.includes(screen) ? screen : kind.first(screens);
  const here = useMemo(() => (all ?? []).filter((t) => t.area === current).sort((a, b) => byNumber(a.number, b.number)), [all, current]);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    const found = term ? here.filter((t) => t.number.toLowerCase().includes(term)) : here;
    const byRow = new Map();
    for (const seat of found) {
      const row = kind.lineOf(seat.number);
      if (!byRow.has(row)) byRow.set(row, []);
      byRow.get(row).push(seat);
    }
    return [...byRow].sort(([a], [b]) => kind.byLine(a, b));
  }, [here, search, kind]);
  const open = (all ?? []).find((t) => t.id === openId);
  const busy = here.filter((t) => t.open_orders > 0).length;

  return (
    <div className="@container">
      <PageHeader
        title={kind.title}
        description={kind.intro}
        actions={
          <>
            <Link to="/tables/qr" className="inline-flex h-10 items-center gap-2 rounded-xl border border-black/10 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              <PrinterIcon size={16} /> Print stickers
            </Link>
            <Button variant="secondary" onClick={() => setEditing('new')}>
              Add one {kind.one}
            </Button>
            <Button icon={PlusIcon} onClick={() => setAdding(true)}>
              Add {kind.one}s
            </Button>
          </>
        }
      />

      {q.loading && (
        <Card>
          <ListSkeleton label={`Loading ${kind.one}s`} rows={4} />
        </Card>
      )}
      {!q.loading && !all && (
        <Card>
          <ErrorState error={q.error} onRetry={q.reload} title={`Couldn't load the ${kind.one}s`} />
        </Card>
      )}
      {all && q.error && (
        <div className="mb-3">
          <Alert tone="warning">
            Couldn&rsquo;t refresh the {kind.one}s: {q.error.message}
          </Alert>
        </div>
      )}
      {all && all.length === 0 && (
        <Card>
          <EmptyState
            icon={TableIcon}
            title={`No ${kind.one}s yet`}
            message={kind.empty}
            action={
              <Button icon={PlusIcon} onClick={() => setAdding(true)}>
                Add {kind.one}s
              </Button>
            }
          />
        </Card>
      )}

      {all && all.length > 0 && (
        <>
          <div className="mb-4 grid grid-cols-3 gap-2 @xl:gap-3">
            <StatTile label={kind.groups} value={formatNumber(screens.length)} />
            <StatTile label={kind.here} value={formatNumber(here.length)} note={`${formatNumber(all.length)} in all`} />
            <StatTile label="With an order" value={formatNumber(busy)} />
          </div>
          <div className="mb-3 flex flex-col gap-3 @xl:flex-row">
            <SearchBox value={search} onChange={setSearch} placeholder={`Search by ${kind.one} number`} label={`Search ${kind.one}s`} className="@xl:max-w-md" />
            <FilterSelect className="@xl:w-48" label={kind.Group} value={current} onChange={(e) => setScreen(e.target.value)}>
              {screens.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </FilterSelect>
            <Button variant="danger-outline" icon={TrashIcon} onClick={() => setRemoving(true)} className="@xl:ml-auto">
              Remove {kind.group}
            </Button>
          </div>

          <Card className="p-3 sm:p-4">
            {rows.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">No {kind.one} matches.</p>
            ) : (
              <ul className="space-y-2">
                {rows.map(([row, seats]) => (
                  <li key={row} className="flex items-start gap-2">
                    <span className={cx('shrink-0 pt-2 text-center font-bold text-slate-400', kind.labelWidth, office ? 'text-xs' : 'text-sm')} aria-hidden="true">
                      {kind.lineLabel(row)}
                    </span>
                    <ul className="flex min-w-0 flex-1 flex-wrap gap-1.5" aria-label={kind.lineName(row)}>
                      {seats.map((seat) => (
                        <li key={seat.id}>
                          <button
                            type="button"
                            onClick={() => setOpenId(seat.id)}
                            aria-label={`${kind.One} ${seat.number}${seat.open_orders ? `, ${plural(seat.open_orders, 'open order')}` : ''}${seat.is_active ? '' : ', switched off'}`}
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
            <p className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-500">
              Coloured {kind.one}s have an order on the way. Crossed-out {kind.one}s are switched off.
            </p>
          </Card>
        </>
      )}

      {open && !qrFor && !editing && !deleting && !billFor && (
        <Modal title={`${kind.One} ${open.number}`} description={`${open.area}${open.is_active ? '' : ' · switched off'}`} size="sm" onClose={() => setOpenId(null)}>
          <div className="flex flex-col gap-2">
            {open.open_orders > 0 && (
              <Link to={`/orders?table=${open.id}`} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700">
                <OrdersIcon size={16} /> Show {plural(open.open_orders, 'open order')}
              </Link>
            )}
            {/* An office can run up a few orders and pay for them together, like a table. A seat never has such a bill. */}
            {office && open.unpaid_total > 0 && (
              <Button variant="secondary" size="lg" icon={ReceiptIcon} onClick={() => setBillFor(open)}>
                Bill · {fmt.money(open.unpaid_total)}
              </Button>
            )}
            <Button variant="secondary" size="lg" icon={QrIcon} onClick={() => setQrFor(open)}>
              QR code
            </Button>
            <Button variant="secondary" size="lg" icon={PencilIcon} onClick={() => setEditing(open)}>
              Edit {kind.one}
            </Button>
            <Button variant="danger-outline" size="lg" icon={TrashIcon} onClick={() => setDeleting(open)}>
              Delete {kind.one}
            </Button>
          </div>
        </Modal>
      )}

      {adding && (
        <Block
          screen={current}
          areas={screens}
          onClose={() => setAdding(false)}
          onSaved={async (name) => {
            setScreen(name);
            await q.reload();
          }}
        />
      )}
      {editing && <TableFormModal table={editing === 'new' ? null : editing} screen={current} onClose={() => setEditing(null)} onSaved={q.reload} />}
      {qrFor && <QrModal table={qrFor} onClose={() => setQrFor(null)} onChanged={q.reload} />}
      {billFor && <TableBillModal table={billFor} onClose={() => setBillFor(null)} onChanged={q.reload} />}

      <ConfirmDialog
        open={Boolean(deleting)}
        title={deleting ? `Delete ${kind.one} ${deleting.number}?` : ''}
        message="Its QR code will stop working, so make sure the sticker is removed. This can’t be undone."
        confirmLabel={`Delete ${kind.one}`}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          await api(`/api/admin/tables/${deleting.id}`, { method: 'DELETE' });
          toast.success(`${kind.One} ${deleting.number} deleted.`);
          setDeleting(null);
          setOpenId(null);
          await q.reload();
        }}
      />
      <ConfirmDialog
        open={removing}
        title={`Remove ${current} and its ${plural(here.length, kind.one)}?`}
        message={`Every sticker of this ${kind.group} stops working. Orders already placed stay in your history. This can’t be undone.`}
        confirmLabel={`Remove ${kind.group}`}
        onCancel={() => setRemoving(false)}
        onConfirm={async () => {
          const done = await api('/api/admin/tables/remove-area', { method: 'POST', body: { area: current } });
          toast.success(`${current} removed (${plural(done.removed, kind.one)}).`);
          setRemoving(false);
          setScreen('');
          await q.reload();
        }}
      />
    </div>
  );
}
