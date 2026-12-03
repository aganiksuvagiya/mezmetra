import { useState } from 'react';
import { Button } from '../../components/Button.jsx';
import ConfirmDialog from '../../components/ConfirmDialog.jsx';
import DiscountDialog from '../../components/DiscountDialog.jsx';
import { Alert, ErrorState } from '../../components/EmptyState.jsx';
import { PrinterIcon } from '../../components/icons.jsx';
import Modal from '../../components/Modal.jsx';
import { Skeleton } from '../../components/Spinner.jsx';
import { useToast } from '../../components/Toast.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { api } from '../../lib/api.js';
import { billOfTable, printBill } from '../../lib/billSlip.js';
import { usePlace } from '../../lib/usePlace.js';
import { useAction, useQuery } from '../../lib/hooks.js';
import { useFmt } from '../../lib/useFmt.js';

const STATUS = { pending: 'Pending', accepted: 'Preparing', completed: 'Served' };

/**
 * A table's running bill: everything it ordered that is not paid yet, added up, with one button to take the payment for all of
 * it together in cash. Orders that come in afterwards get a bill of their own.
 */
export default function TableBillModal({ table, onClose, onChanged }) {
  const fmt = useFmt();
  const toast = useToast();
  const { vendor } = useAuth();
  const place = usePlace(); // a table, or an office of a building
  const q = useQuery(() => api(`/api/admin/tables/${table.id}/bill`), [table.id], { interval: 8000 });
  const [run, busy] = useAction();
  const [confirm, setConfirm] = useState(false); // "Paid by cash" was pressed and waits for the "Yes"
  const [error, setError] = useState(null);
  const [discounting, setDiscounting] = useState(false);
  const [removing, setRemoving] = useState(false); // "Remove" was pressed on the discount and waits for the "Yes"

  const cashOffered = vendor?.payment_methods?.includes('cash') ?? true;
  const bill = q.data;

  // The orders the discount is for, so that a bill that changed meanwhile is not discounted unseen.
  const changeDiscount = async (method, discount) => {
    await api(`/api/admin/tables/${table.id}/discount`, { method, ...(discount && { body: { ...discount, order_ids: bill.orders.map((o) => o.id) } }) });
    await q.reload();
    onChanged?.();
  };

  const settle = () =>
    run(async () => {
      setError(null);
      try {
        // The orders being paid for: if the bill has changed meanwhile, the server records nothing and says so.
        const body = { method: 'cash', order_ids: bill.orders.map((o) => o.id) };
        const done = await api(`/api/admin/tables/${table.id}/settle`, { method: 'POST', body });
        toast.success(`${done.settled} ${done.settled === 1 ? 'order' : 'orders'} paid (${fmt.money(done.total)}) for ${place.lower} ${table.number}.`);
        onChanged?.();
        onClose();
      } catch (e) {
        setError(e.message);
        setConfirm(false);
        q.reload();
      }
    });

  const footer = (
    <>
      <Button variant="secondary" onClick={onClose}>
        Close
      </Button>
      {bill && bill.count > 0 && !confirm && (
        <Button variant="secondary" icon={PrinterIcon} onClick={() => printBill(billOfTable(bill), vendor)}>
          Print bill
        </Button>
      )}
      {bill && bill.count > 0 && cashOffered && !confirm && (
        <Button disabled={busy} onClick={() => setConfirm(true)}>
          Paid by cash
        </Button>
      )}
      {bill && bill.count > 0 && confirm && (
        <>
          <Button variant="secondary" disabled={busy} onClick={() => setConfirm(false)}>
            Back
          </Button>
          <Button busy={busy} onClick={settle}>
            Yes, {fmt.money(bill.total)} received in cash
          </Button>
        </>
      )}
    </>
  );

  return (
    <>
    <Modal title={`Bill · ${place.word} ${table.number}`} description={`Everything this ${place.lower} has ordered that is not paid yet.`} size="md" onClose={onClose} footer={footer}>
      {q.loading && <Skeleton className="h-32 rounded-xl" />}
      {!q.loading && !bill && <ErrorState error={q.error} onRetry={q.reload} title="Couldn't load the bill" />}
      {bill && (
        <div className="space-y-4">
          {error && <Alert>{error}</Alert>}
          {bill.count === 0 ? (
            <p className="rounded-xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-600">Nothing to pay: this {place.lower} has no unpaid orders.</p>
          ) : (
            <>
              <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                {bill.orders.map((o) => (
                  <li key={o.id} className="flex items-start justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900">
                        Order #{o.number} <span className="font-normal text-slate-500">· {STATUS[o.status] ?? o.status}</span>
                      </p>
                      <p className="mt-0.5 break-words text-xs text-slate-500">{o.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}</p>
                    </div>
                    <p className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">{fmt.money(o.total)}</p>
                  </li>
                ))}
              </ul>
              <div className="rounded-xl bg-slate-50 px-4 py-3">
                {bill.discount > 0 && (
                  <p className="mb-2 flex items-baseline justify-between gap-3 text-sm">
                    <span className="text-slate-600">
                      Discount
                      <button type="button" onClick={() => setRemoving(true)} className="ml-2 text-xs font-semibold text-red-700 underline underline-offset-2">
                        Remove
                      </button>
                    </span>
                    <span className="tabular-nums text-emerald-700">− {fmt.money(bill.discount)}</span>
                  </p>
                )}
                <p className="flex items-baseline justify-between gap-3 text-base font-bold text-slate-900">
                  <span>Total to collect</span>
                  <span className="tabular-nums">{fmt.money(bill.total)}</span>
                </p>
              </div>
              {!confirm && (
                <Button variant="secondary" size="sm" onClick={() => setDiscounting(true)}>
                  {bill.discount > 0 ? 'Change discount' : 'Give discount'}
                </Button>
              )}
              {confirm && (
                <Alert tone="warning">
                  Only press <strong>Yes</strong> once the {fmt.money(bill.total)} has really arrived. All {bill.count} {bill.count === 1 ? 'order' : 'orders'} will be marked paid.
                </Alert>
              )}
            </>
          )}
        </div>
      )}
    </Modal>
    {discounting && bill && (
      <DiscountDialog
        title={`Discount · ${place.word} ${table.number}`}
        orders={bill.orders}
        total={bill.total}
        onClose={() => setDiscounting(false)}
        onGive={async (discount) => {
          await changeDiscount('POST', discount);
          toast.success(`Discount given on the bill of ${place.lower} ${table.number}.`);
        }}
      />
    )}
    <ConfirmDialog
      open={removing}
      title="Remove the discount?"
      message={bill ? `The bill goes back to its full amount: the ${fmt.money(bill.discount)} discount is taken off.` : ''}
      confirmLabel="Remove discount"
      cancelLabel="Keep discount"
      onCancel={() => setRemoving(false)}
      onConfirm={async () => {
        await changeDiscount('DELETE');
        setRemoving(false);
        toast.success(`Discount removed from the bill of ${place.lower} ${table.number}.`);
      }}
    />
    </>
  );
}
