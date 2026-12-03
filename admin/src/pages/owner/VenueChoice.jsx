const CHOICES = [
  { value: 'restaurant', title: 'Restaurant or café', text: 'A QR code on each table. Orders reach the kitchen at once; diners pay at the counter or online.' },
  { value: 'theatre', title: 'Theatre or cinema', text: 'A QR sticker on each seat. Online orders reach the kitchen once paid; cash orders reach it at once.' },
  { value: 'office', title: 'Office building', text: 'A QR sticker in each office, by wing and floor. Orders reach the kitchen at once; cash on delivery or online.' },
];

/** How each type is written in the owner console. */
export const TYPE_LABEL = { restaurant: 'Restaurant', theatre: 'Theatre', office: 'Office building' };
/** What the field for a customer's name is called. */
export const NAME_LABEL = { restaurant: 'Restaurant name', theatre: 'Theatre name', office: 'Business name' };

/** The platform owner's choice of what a customer is: a restaurant, a theatre or an office building. */
export default function VenueChoice({ value, onChange }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-sm font-medium text-slate-700">Type of business</legend>
      <div className="space-y-2">
        {CHOICES.map((choice) => (
          <label
            key={choice.value}
            className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 transition-colors has-checked:border-brand-500 has-checked:bg-brand-50 has-focus-visible:ring-2 has-focus-visible:ring-brand-500 has-focus-visible:ring-offset-1"
          >
            <input type="radio" name="venue_type" value={choice.value} checked={value === choice.value} onChange={() => onChange(choice.value)} className="mt-0.5 size-4 shrink-0 accent-brand-600" />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-slate-900">{choice.title}</span>
              <span className="mt-0.5 block text-xs text-slate-600">{choice.text}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
