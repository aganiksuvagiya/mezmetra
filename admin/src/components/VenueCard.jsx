import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Card, CardHeader } from './Card.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import { useToast } from './Toast.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../lib/api.js';

const KINDS = [
  {
    value: 'restaurant',
    title: 'Restaurant or café',
    text: 'A QR code on each table. Orders reach the kitchen at once; diners pay at the counter or online.',
    change: 'Seats or offices are called tables again, and cash at the counter is offered as you set it in Payments. New orders reach the kitchen at once.',
  },
  {
    value: 'theatre',
    title: 'Theatre or cinema',
    text: 'A QR sticker on each seat. Online orders reach the kitchen once paid; cash orders reach it at once.',
    change: 'Tables are called seats. An order paid online reaches the kitchen after it is paid; a cash order reaches it at once (switch cash off in Payments to take paid orders only).',
  },
  {
    value: 'office',
    title: 'Office building',
    text: 'A QR sticker in each office, by wing and floor. Orders reach the kitchen at once; cash on delivery or online.',
    change: 'Tables are called offices and areas are wings. New orders reach the kitchen at once; cash is collected on delivery, and no table code is asked for.',
  },
];

/** What kind of business this is. It changes how ordering works, so it asks before it saves. */
export default function VenueCard() {
  const { vendor, updateVendor } = useAuth();
  const toast = useToast();
  const [wanted, setWanted] = useState(null);
  const venue = vendor.venue_type ?? 'restaurant';
  const next = KINDS.find((k) => k.value === wanted);

  return (
    <Card as="section" aria-labelledby="venue">
      <CardHeader id="venue" title="Type of business" description="How people order from you." />
      <div className="space-y-3 p-4 sm:p-5">
        <fieldset className="min-w-0 space-y-2">
          <legend className="sr-only">Type of business</legend>
          {KINDS.map((kind) => (
            <label
              key={kind.value}
              className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 transition-colors has-checked:border-brand-500 has-checked:bg-brand-50 has-focus-visible:ring-2 has-focus-visible:ring-brand-500 has-focus-visible:ring-offset-1"
            >
              <input type="radio" name="venue-type" value={kind.value} checked={venue === kind.value} onChange={() => setWanted(kind.value)} className="mt-0.5 size-4 shrink-0 accent-brand-600" />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-slate-900">{kind.title}</span>
                <span className="mt-0.5 block text-xs text-slate-600">{kind.text}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {venue !== 'restaurant' && (
          <p className="text-sm text-slate-600">
            Next: add your{' '}
            <Link to="/tables" className="font-semibold text-brand-700 underline underline-offset-2">{venue === 'office' ? 'offices' : 'seats'}</Link> and check how people can pay in{' '}
            <Link to="/payments" className="font-semibold text-brand-700 underline underline-offset-2">Payments</Link>.
          </p>
        )}
      </div>
      <ConfirmDialog
        open={Boolean(next)}
        title={next ? `Change to ${next.title.toLowerCase()}?` : ''}
        message={next?.change ?? ''}
        confirmLabel="Change"
        cancelLabel="Keep as it is"
        tone="primary"
        onCancel={() => setWanted(null)}
        onConfirm={async () => {
          updateVendor(await api('/api/admin/vendor', { method: 'PATCH', body: { venue_type: wanted } }));
          toast.success('Type of business saved.');
          setWanted(null);
        }}
      />
    </Card>
  );
}
