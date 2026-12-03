import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/Button.jsx';
import { Card, PageHeader } from '../../components/Card.jsx';
import { Alert, EmptyState, ErrorState } from '../../components/EmptyState.jsx';
import FilterSelect from '../../components/FilterSelect.jsx';
import { PrinterIcon, QrIcon } from '../../components/icons.jsx';
import { Skeleton } from '../../components/Spinner.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { api } from '../../lib/api.js';
import { plural } from '../../lib/format.js';
import { useDocumentTitle, useQuery } from '../../lib/hooks.js';
import { byNumber, firstScreen, firstWing } from '../../lib/seats.js';
import { printStickers, stickerHint, stickersPerPage } from '../../lib/stickerSheet.js';
import { usePlace } from '../../lib/usePlace.js';

const SHOWN = 8; // stickers previewed on the screen

/** The QR codes of a theatre (one screen at a time) or of an office building (one wing at a time), printed as stickers on A4 sheets. */
export default function StickerPage() {
  useDocumentTitle('QR stickers');
  const { vendor } = useAuth();
  const { office, lower, lowers } = usePlace();
  const group = office ? 'wing' : 'screen';
  const areas = useQuery(() => api('/api/admin/tables/areas'), []);
  const screens = [...(areas.data ?? [])].sort(byNumber);
  const [chosen, setChosen] = useState('');
  const screen = screens.includes(chosen) ? chosen : (office ? firstWing : firstScreen)(screens);
  const q = useQuery(() => api('/api/admin/tables/qr-sheet', { query: { area: screen } }), [screen], { enabled: Boolean(screen) });
  const seats = q.data;
  const pages = seats ? Math.ceil(seats.length / stickersPerPage(vendor?.venue_type)) : 0;
  // The list that is shown must be the chosen screen's (not the one before, while the new one loads).
  const ready = Boolean(seats?.length) && seats.every((s) => s.area === screen);

  return (
    <>
      <PageHeader
        title="QR stickers"
        description={`Print one ${group} at a time, cut the stickers out and put one ${office ? 'in' : 'on'} each ${lower}.`}
        actions={
          <Button icon={PrinterIcon} disabled={!ready} onClick={() => printStickers(seats, { name: vendor?.name, venueType: vendor?.venue_type })}>
            Print stickers
          </Button>
        }
      />

      {areas.data && screens.length === 0 && (
        <Card>
          <EmptyState
            icon={QrIcon}
            title={`No ${lowers} yet`}
            message={`Add your ${lowers} first and each one gets its own QR code.`}
            action={
              <Link to="/tables" className="inline-flex h-10 items-center rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700">
                Add {lowers}
              </Link>
            }
          />
        </Card>
      )}

      {screens.length > 0 && (
        <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center">
          <FilterSelect className="sm:w-56" label={office ? 'Wing' : 'Screen'} value={screen} onChange={(e) => setChosen(e.target.value)}>
            {screens.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </FilterSelect>
          {ready && (
            <p role="status" className="text-sm text-slate-600">
              {plural(seats.length, 'sticker')} on {plural(pages, 'A4 sheet')} (switched-off {lowers} are left out)
            </p>
          )}
        </div>
      )}

      {(areas.error || q.error) && !seats && (
        <Card>
          <ErrorState error={areas.error || q.error} onRetry={areas.error ? areas.reload : q.reload} title="Couldn't load the QR codes" />
        </Card>
      )}
      {q.error && seats && <Alert tone="warning">Couldn&rsquo;t refresh: {q.error.message}</Alert>}
      {screen && !seats && !q.error && <Skeleton className="h-64 rounded-2xl" />}

      {seats && seats.length === 0 && (
        <Alert tone="info">
          Every {lower} of this {group} is switched off, so there is nothing to print.
        </Alert>
      )}
      {ready && (
        <>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {seats.slice(0, SHOWN).map((seat) => (
              <li key={seat.id} className="flex flex-col items-center rounded-2xl border border-dashed border-slate-300 bg-white p-4 text-center">
                <p className="max-w-full truncate text-xs font-bold text-slate-700">{vendor?.name}</p>
                <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(seat.svg)}`} alt={`QR code for ${lower} ${seat.number}`} className="my-2 size-28" />
                <p className="text-xl font-extrabold text-slate-900">{seat.number}</p>
                <p className="text-xs text-slate-500">{stickerHint(seat.area)}</p>
              </li>
            ))}
          </ul>
          {seats.length > SHOWN && <p className="pt-3 text-sm text-slate-500">And {plural(seats.length - SHOWN, 'more sticker')} in the print.</p>}
        </>
      )}
    </>
  );
}
