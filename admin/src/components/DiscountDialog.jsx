import { useState } from 'react';
import { LEAST_TO_PAY, discountPaise, shareDiscount, withDiscount } from '../../../shared/discount.js';
import { cx } from '../lib/cx.js';
import { useAction } from '../lib/hooks.js';
import { useFmt } from '../lib/useFmt.js';
import { Button } from './Button.jsx';
import { Alert } from './EmptyState.jsx';
import { Input } from './Field.jsx';
import Modal from './Modal.jsx';

const KINDS = [
  ['amount', '₹ off'],
  ['percent', '% off'],
];
const USUAL = [5, 10, 15, 20]; // percentages given often enough to be one press
const paise = (rupees) => Math.round(Number(rupees) * 100);

/**
 * Asks how much to take off a bill and shows the new total before anything is saved. `orders` are the orders on the bill as
 * [{ subtotal, full_tax }] in rupees; `total` is what is owed now. `onGive({ type, value })` saves it.
 */
export default function DiscountDialog({ title, orders, total, onGive, onClose }) {
  const fmt = useFmt();
  const [type, setType] = useState('amount');
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const [run, busy] = useAction();

  const value = Number(text);
  const subtotals = orders.map((o) => paise(o.subtotal));
  const dishes = subtotals.reduce((n, s) => n + s, 0);
  const off = value > 0 ? discountPaise(dishes, { type, value }) : 0;
  const problem =
    text === '' ? null : !(value > 0) ? 'Enter a number above zero.' : type === 'percent' && value >= 100 ? 'A percentage must be below 100.' : off > dishes - LEAST_TO_PAY ? `At least ${fmt.money(LEAST_TO_PAY / 100)} of the dishes must be left to pay.` : null;
  // The same sums the server makes, so the total shown is the total saved.
  const parts = off > 0 && !problem ? shareDiscount(off, subtotals) : null;
  const next = parts && orders.reduce((n, o, i) => n + withDiscount({ subtotal_paise: subtotals[i], tax_paise: paise(o.full_tax) }, parts[i]).total_paise, 0);

  const submit = (e) => {
    e.preventDefault();
    if (!parts) {
      setError(problem ?? 'Enter the discount.');
      return;
    }
    run(async () => {
      setError(null);
      try {
        await onGive({ type, value });
        onClose();
      } catch (err) {
        setError(err.message);
      }
    });
  };

  return (
    <Modal
      title={title}
      description="Taken off the dishes; tax is charged on what is left."
      size="sm"
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" busy={busy} disabled={!parts}>
            Give discount
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <div role="radiogroup" aria-label="Kind of discount" className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
          {KINDS.map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              role="radio"
              aria-checked={type === kind}
              onClick={() => {
                setType(kind);
                setText('');
                setError(null);
              }}
              className={cx('h-9 rounded-lg text-sm font-semibold transition-colors', type === kind ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900')}
            >
              {label}
            </button>
          ))}
        </div>
        <Input
          label={type === 'percent' ? 'Percentage' : 'Amount in rupees'}
          value={text}
          onChange={(e) => {
            setText(e.target.value.replace(/[^0-9.]/g, ''));
            setError(null);
          }}
          inputMode="decimal"
          autoComplete="off"
          autoFocus
          prefix={type === 'amount' ? '₹' : undefined}
          error={problem ?? undefined}
        />
        {type === 'percent' && (
          <div className="flex gap-2">
            {USUAL.map((n) => (
              <Button key={n} variant="secondary" size="sm" className="flex-1" onClick={() => setText(String(n))}>
                {n}%
              </Button>
            ))}
          </div>
        )}
        <dl className="space-y-1.5 rounded-xl bg-slate-50 px-4 py-3 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-slate-600">To pay now</dt>
            <dd className="tabular-nums text-slate-900">{fmt.money(total)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-600">Discount</dt>
            <dd className="tabular-nums text-slate-900">{parts ? `− ${fmt.money(off / 100)}` : '—'}</dd>
          </div>
          <div className="flex justify-between gap-3 border-t border-slate-200 pt-2 text-base font-bold text-slate-900">
            <dt>New total</dt>
            <dd className="tabular-nums">{parts ? fmt.money(next / 100) : '—'}</dd>
          </div>
        </dl>
      </div>
    </Modal>
  );
}
