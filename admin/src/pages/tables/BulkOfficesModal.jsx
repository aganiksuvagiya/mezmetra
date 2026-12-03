import { useState } from 'react';
import { Button } from '../../components/Button.jsx';
import { Alert } from '../../components/EmptyState.jsx';
import { focusFirstInvalid, Input } from '../../components/Field.jsx';
import Modal from '../../components/Modal.jsx';
import { useToast } from '../../components/Toast.jsx';
import { api, splitFieldErrors } from '../../lib/api.js';
import { cx } from '../../lib/cx.js';
import { plural } from '../../lib/format.js';
import { useAction } from '../../lib/hooks.js';
import { officeNumber, ONLY_WING } from '../../../../shared/venue.js';

const MOST = 600; // the API's limit for one block
const MOST_WINGS = 12;

/** "a, B ,c" -> ['A', 'B', 'C'] */
const wingsIn = (text) => [...new Set(text.toUpperCase().split(/[\s,]+/).filter(Boolean))];

/** Adds a building's offices at once: every office of a run of floors, in one wing or in several. */
export default function BulkOfficesModal({ areas = [], onClose, onSaved }) {
  const toast = useToast();
  const [run, busy] = useAction();
  // A building that already has lettered wings starts on "Several wings".
  const [several, setSeveral] = useState(() => areas.some((a) => /^wing /i.test(a)));
  const [values, setValues] = useState({ wings: 'A, B', floor_from: '1', floor_to: '10', per_floor: '10' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);

  const set = (field) => (e) => {
    let value = e.target.value;
    if (field === 'wings') value = value.replace(/[^A-Za-z0-9, ]/g, '').toUpperCase();
    else value = value.replace(/\D/g, '').slice(0, 2);
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  const wings = several ? wingsIn(values.wings) : [];
  const from = values.floor_from === '' ? NaN : Number(values.floor_from);
  const to = values.floor_to === '' ? NaN : Number(values.floor_to);
  const perFloor = Number(values.per_floor);
  const floors = to >= from ? to - from + 1 : 0;
  const wingCount = several ? wings.length : 1;
  const count = floors > 0 && perFloor >= 1 ? wingCount * floors * perFloor : 0;
  const first = count > 0 ? officeNumber(wings[0] ?? '', from, 1) : '';
  const last = count > 0 ? officeNumber(wings[wings.length - 1] ?? '', to, perFloor) : '';

  const validate = () => {
    const next = {};
    if (several && wings.length === 0) next.wings = 'Name the wings, like A, B, C.';
    else if (wings.some((w) => w.length > 4)) next.wings = 'Keep each wing name to 4 letters or digits.';
    else if (wings.length > MOST_WINGS) next.wings = `Add at most ${MOST_WINGS} wings at a time.`;
    if (Number.isNaN(from)) next.floor_from = 'Enter a floor (0 is the ground floor).';
    if (Number.isNaN(to)) next.floor_to = 'Enter the top floor.';
    else if (to < from) next.floor_to = 'This floor is below the first one.';
    if (!(perFloor >= 1)) next.per_floor = 'A floor has at least 1 office.';
    else if (count > MOST) next.per_floor = `That is ${count} offices. Add at most ${MOST} at a time.`;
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
        const done = await api('/api/admin/tables/bulk-offices', { method: 'POST', body: { wings, floor_from: from, floor_to: to, per_floor: perFloor } });
        toast.success(`${plural(done.created, 'office')} added${done.already_there ? `; ${done.already_there} existed already` : ''}.`);
        await onSaved(wings.length ? `Wing ${wings[0]}` : ONLY_WING);
        onClose();
      } catch (error) {
        const { fields, formError: message } = splitFieldErrors(error, ['wings', 'floor_from', 'floor_to', 'per_floor']);
        setErrors(fields);
        setFormError(message);
        if (Object.keys(fields).length) focusFirstInvalid(form);
      }
    });
  };

  const choose = (value) => {
    setSeveral(value);
    setErrors({});
  };

  return (
    <Modal
      title="Add offices"
      description="All the offices of a run of floors at once. Each office gets its own QR code."
      onClose={onClose}
      dismissible={!busy}
      onSubmit={submit}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" busy={busy}>
            {busy ? 'Adding…' : count > 0 && count <= MOST ? `Add ${plural(count, 'office')}` : 'Add offices'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {formError && <Alert>{formError}</Alert>}
        <fieldset className="min-w-0">
          <legend className="mb-1.5 text-sm font-medium text-slate-700">Wings in the building</legend>
          <div className="grid grid-cols-2 gap-2">
            {[
              [false, 'One wing'],
              [true, 'Several wings'],
            ].map(([value, label]) => (
              <label
                key={label}
                className={cx(
                  'flex h-11 cursor-pointer items-center justify-center rounded-xl border text-sm font-semibold transition-colors has-focus-visible:ring-2 has-focus-visible:ring-brand-500 has-focus-visible:ring-offset-1',
                  several === value ? 'border-brand-500 bg-brand-50 text-brand-800' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                )}
              >
                <input type="radio" name="wing-count" className="sr-only" checked={several === value} onChange={() => choose(value)} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        {several && (
          <Input label="Wing names" hint="With commas between them, like A, B, C." value={values.wings} onChange={set('wings')} error={errors.wings} required autoComplete="off" maxLength={80} />
        )}
        <div className="grid grid-cols-2 gap-4">
          <Input label="First floor" hint="0 is the ground floor." value={values.floor_from} onChange={set('floor_from')} error={errors.floor_from} required inputMode="numeric" />
          <Input label="Last floor" value={values.floor_to} onChange={set('floor_to')} error={errors.floor_to} required inputMode="numeric" />
        </div>
        <Input
          label={several ? 'Offices on each floor of a wing' : 'Offices on each floor'}
          value={values.per_floor}
          onChange={set('per_floor')}
          error={errors.per_floor}
          required
          inputMode="numeric"
        />
        {count > 0 && count <= MOST && (
          <p role="status" className="rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
            {plural(count, 'office')}: <strong>{first}</strong> to <strong>{last}</strong>
          </p>
        )}
      </div>
    </Modal>
  );
}
