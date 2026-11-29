import { useState } from 'react';
import { Button } from '../../components/Button.jsx';
import { Alert } from '../../components/EmptyState.jsx';
import { focusFirstInvalid, Input } from '../../components/Field.jsx';
import Modal from '../../components/Modal.jsx';
import { useToast } from '../../components/Toast.jsx';
import { api, splitFieldErrors } from '../../lib/api.js';
import { plural } from '../../lib/format.js';
import { useAction } from '../../lib/hooks.js';
import { isScreenName } from '../../lib/seats.js';

const MOST = 600; // the API's limit for one block

/** "Screen 2" is shortened to "S2" on the seat numbers; a name without a number gets no short code. */
const shortFor = (screen) => {
  const number = /(\d+)\s*$/.exec(screen)?.[1];
  return number ? `S${number}` : '';
};

/** Adds a block of seats to a screen: a run of rows, each with the same seat numbers. */
export default function BulkSeatsModal({ screen = '', onClose, onSaved }) {
  const toast = useToast();
  const [run, busy] = useAction();
  // More seats for the screen being looked at; an area left over from tables ("Indoor") is not offered as a screen.
  const start = isScreenName(screen) ? screen : 'Screen 1';
  const [values, setValues] = useState({ area: start, prefix: shortFor(start), row_from: 'A', row_to: 'J', seat_from: '1', seat_to: '20' });
  const [ownPrefix, setOwnPrefix] = useState(false); // once typed, the short code no longer follows the screen's name
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);

  const set = (field) => (e) => {
    let value = e.target.value;
    if (field === 'prefix') value = value.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8);
    if (field === 'row_from' || field === 'row_to') value = value.replace(/[^A-Za-z]/g, '').toUpperCase().slice(-1);
    if (field === 'seat_from' || field === 'seat_to') value = value.replace(/\D/g, '').slice(0, 3);
    if (field === 'prefix') setOwnPrefix(true);
    setValues((v) => ({ ...v, [field]: value, ...(field === 'area' && !ownPrefix ? { prefix: shortFor(value) } : {}) }));
    setErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  const from = Number(values.seat_from);
  const to = Number(values.seat_to);
  const rows = values.row_from && values.row_to ? values.row_to.charCodeAt(0) - values.row_from.charCodeAt(0) + 1 : 0;
  const count = rows > 0 && from >= 1 && to >= from ? rows * (to - from + 1) : 0;
  const numberOf = (row, seat) => `${values.prefix ? `${values.prefix}-` : ''}${row}${seat}`;

  const validate = () => {
    const next = {};
    if (!values.area.trim()) next.area = 'Name the screen, like Screen 1.';
    if (!values.row_from) next.row_from = 'Enter a letter.';
    if (!values.row_to) next.row_to = 'Enter a letter.';
    else if (rows < 1) next.row_to = 'This row comes before the first one.';
    if (!(from >= 1)) next.seat_from = 'Seat numbers start at 1.';
    if (!(to >= 1)) next.seat_to = 'Enter the last seat number.';
    else if (to < from) next.seat_to = 'This number is below the first one.';
    else if (count > MOST) next.seat_to = `That is ${count} seats. Add at most ${MOST} at a time.`;
    return next;
  };

  const submit = (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const found = validate();
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length) {
      focusFirstInvalid(form);
      return;
    }
    run(async () => {
      try {
        const body = { area: values.area.trim(), prefix: values.prefix, row_from: values.row_from, row_to: values.row_to, seat_from: from, seat_to: to };
        const done = await api('/api/admin/tables/bulk', { method: 'POST', body });
        toast.success(`${plural(done.created, 'seat')} added${done.already_there ? `; ${done.already_there} existed already` : ''}.`);
        await onSaved(body.area);
        onClose();
      } catch (error) {
        const { fields, formError: message } = splitFieldErrors(error, ['area', 'prefix', 'row_from', 'row_to', 'seat_from', 'seat_to']);
        setErrors(fields);
        setFormError(message);
        if (Object.keys(fields).length) focusFirstInvalid(form);
      }
    });
  };

  return (
    <Modal
      title="Add seats"
      description="All the seats of a run of rows at once. Each seat gets its own QR code."
      onClose={onClose}
      dismissible={!busy}
      onSubmit={submit}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" busy={busy}>
            {busy ? 'Adding…' : count > 0 && count <= MOST ? `Add ${plural(count, 'seat')}` : 'Add seats'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {formError && <Alert>{formError}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Screen" value={values.area} onChange={set('area')} error={errors.area} required maxLength={40} autoComplete="off" />
          <Input label="Short code" hint="Put before each seat number. Leave empty if you have one screen." value={values.prefix} onChange={set('prefix')} error={errors.prefix} autoComplete="off" />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Input label="First row" value={values.row_from} onChange={set('row_from')} error={errors.row_from} required autoComplete="off" />
          <Input label="Last row" value={values.row_to} onChange={set('row_to')} error={errors.row_to} required autoComplete="off" />
          <Input label="First seat" value={values.seat_from} onChange={set('seat_from')} error={errors.seat_from} required inputMode="numeric" />
          <Input label="Last seat" value={values.seat_to} onChange={set('seat_to')} error={errors.seat_to} required inputMode="numeric" />
        </div>
        {count > 0 && count <= MOST && (
          <p role="status" className="rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
            {plural(count, 'seat')}: <strong>{numberOf(values.row_from, from)}</strong> to <strong>{numberOf(values.row_to, to)}</strong>
          </p>
        )}
      </div>
    </Modal>
  );
}
